import { EMPTY } from "../core/board.ts";
import { colOf, index, rowOf } from "../core/geometry.ts";
import { nextColour } from "../game/colours.ts";
import { formatDuration } from "../game/timer.ts";
import { variantName } from "../core/layout.ts";
import { SudokuBoard, SudokuKeypad } from "./board.ts";
import { ENDLESS_LABEL, type AppController, type PuzzleRef, isVariantDayRef } from "./controller.ts";
import { type Child, Component, h, topBar } from "./dom.ts";
import { type InputMode, toggleMode } from "./input-mode.ts";
import { shareResultsButton } from "./share.ts";
import { ScreenWakeLock } from "./wake-lock.ts";
import { lockZoom } from "./zoom-lock.ts";

/**
 * `<sudoku-play>`: one puzzle being played. The timer runs only while this
 * screen is open and the page is visible, and so does a screen wake lock (the
 * phone stays awake while playing, not while paused or solved). Keyboard: digits, Backspace/Delete/0
 * to erase, arrows to move, N for notes, C for colour pens, Escape to deselect, Ctrl/Cmd+Z to undo.
 *
 * Colour mode (see `Game.cycleColour`): tapping a cell cycles its colour
 * instead of selecting it, and digits and Erase are off, so a tap can never
 * place a digit or note. Colours are the player's own aid, but each change is
 * logged in the replay (`colour` with the cell's new pen, `clearColours`) so an
 * admin sees them in step with the moves. Notes and Colours are exclusive toggles: turning one on turns
 * the other off.
 *
 * Number hold: a long press on a keypad number (or its context menu, or
 * Shift and the number) holds it. While held, its cells are highlighted and a
 * tap on an empty cell places it there (with Notes on, toggles it as a note);
 * filled and given cells are only selected. A tap on the held key releases it,
 * a tap or long press on another switches to that one, and the hold ends when
 * all nine are placed, when Colours goes on, on Escape and on solving. Typed
 * digits still go to the selected cell.
 */
export class PlayScreen extends Component {
  app!: AppController;
  /** Today's game number, the endless puzzle or the variant of the day. */
  ref: PuzzleRef = 0;
  #selected = -1;
  #mode: InputMode = "digits";
  /** The held digit, 0 for none. */
  #held = 0;
  #paused = false;
  readonly #board = document.createElement("sudoku-board") as SudokuBoard;
  readonly #keypad = document.createElement("sudoku-keypad") as SudokuKeypad;
  readonly #timer = h("span", { class: "timer" });
  #tick = 0;
  readonly #wakeLock = new ScreenWakeLock();
  /** Lets the page zoom and its text be selected again, once the game is off screen. */
  #unlockZoom: () => void = () => {};

  constructor() {
    super();
    this.#board.addEventListener("cell-select", (e) => this.#tap((e as CustomEvent<number>).detail));
    this.#keypad.holdable = true;
    this.#keypad.addEventListener("digit", (e) => this.#pressKey((e as CustomEvent<number>).detail));
    this.#keypad.addEventListener("hold", (e) => this.#hold((e as CustomEvent<number>).detail));
  }

  override connectedCallback(): void {
    this.app.update(this.ref, (g) => g.resume(this.app.nowMs()), { a: "resume" });
    document.addEventListener("visibilitychange", this.#onVisibility);
    window.addEventListener("keydown", this.#onKey);
    this.#unlockZoom = lockZoom(document);
    this.#tick = window.setInterval(() => this.#showTime(), 250);
    super.connectedCallback();
  }

  disconnectedCallback(): void {
    document.removeEventListener("visibilitychange", this.#onVisibility);
    window.removeEventListener("keydown", this.#onKey);
    this.#unlockZoom();
    clearInterval(this.#tick);
    this.#wakeLock.set(false);
    this.app.update(this.ref, (g) => g.pause(this.app.nowMs()), { a: "pause" });
  }

  get #game() {
    return this.app.gameOf(this.ref);
  }

  #showTime(): void {
    const game = this.#game;
    if (game) this.#timer.textContent = formatDuration(game.elapsedMs(this.app.nowMs()));
  }

  #select(i: number): void {
    this.#selected = i;
    this.update();
  }

  /** A tap on a cell: paints it in colour mode, else selects it, and puts a held digit in it if it is empty. */
  #tap(i: number): void {
    if (this.#colourMode) {
      if (!this.#paused) this.#paint(i);
      return;
    }
    this.#select(i);
    if (this.#held && this.#game?.board.get(i) === EMPTY) this.#input(this.#held);
  }

  /** A short press of a keypad number: enters it, or with a hold on, releases or moves the hold. */
  #pressKey(digit: number): void {
    if (!this.#held) this.#input(digit);
    else if (digit === this.#held) this.#release();
    else this.#hold(digit);
  }

  /** Holds `digit`, unless the pad is off or all nine are placed. */
  #hold(digit: number): void {
    const g = this.#game;
    if (!g || g.isComplete || this.#paused || this.#colourMode || g.digitCounts()[digit]! >= 9) return;
    this.#held = digit;
    this.update();
  }

  #release(): void {
    this.#held = 0;
    this.update();
  }

  /** Cycles cell `i`'s colour, logging the pen it ends up with. */
  #paint(i: number): void {
    const g = this.#game;
    if (g) this.app.update(this.ref, (game) => game.cycleColour(i), { a: "colour", c: i, p: nextColour(g.colours.get(i)) });
  }

  #pause(): void {
    this.app.update(this.ref, (g) => g.pause(this.app.nowMs()), { a: "pause" });
    if (this.#game?.isComplete === false) this.#paused = true;
    this.update();
  }

  #resume(): void {
    this.#paused = false;
    this.app.update(this.ref, (g) => g.resume(this.app.nowMs()), { a: "resume" });
    this.update();
  }

  #input(digit: number): void {
    const g = this.#game;
    const i = this.#selected;
    if (!g || i < 0 || this.#paused || this.#colourMode || g.board.isGiven(i)) return;
    if (this.#notesMode) this.app.update(this.ref, (game) => game.toggleNote(i, digit), { a: g.notes.has(i, digit) ? "noteRemove" : "noteAdd", c: i, d: digit });
    else if (g.board.get(i) === digit) this.app.update(this.ref, (game) => game.erase(i), { a: "erase", c: i });
    else this.app.update(this.ref, (game) => game.place(i, digit, this.app.nowMs()), { a: "place", c: i, d: digit });
  }

  #erase(): void {
    const i = this.#selected;
    if (i >= 0 && !this.#paused && !this.#colourMode) this.app.update(this.ref, (g) => g.erase(i), { a: "erase", c: i });
  }

  #undo(): void {
    if (!this.#paused) this.app.update(this.ref, (g) => g.undo(), { a: "undo" });
  }

  get #notesMode(): boolean {
    return this.#mode === "notes";
  }

  get #colourMode(): boolean {
    return this.#mode === "colour";
  }

  /** Presses the Notes or Colours toggle. The replay logs notes mode going on or off, also when Colours turns it off. */
  #toggle(target: "notes" | "colour"): void {
    const wasNotes = this.#notesMode;
    this.#mode = toggleMode(this.#mode, target);
    if (this.#colourMode) this.#held = 0;
    if (this.#notesMode !== wasNotes) this.app.log(this.ref, { a: "notes", on: this.#notesMode });
    this.update();
  }

  #move(dRow: number, dCol: number): void {
    const i = this.#selected < 0 ? 40 : this.#selected;
    this.#select(index((rowOf(i) + dRow + 9) % 9, (colOf(i) + dCol + 9) % 9));
  }

  readonly #onVisibility = (): void => {
    this.app.log(this.ref, { a: document.hidden ? "hidden" : "visible" });
    if (document.hidden) this.#pause();
  };

  readonly #onKey = (e: KeyboardEvent): void => {
    if (e.altKey) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      this.#undo();
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    // Shift turns the number row into symbols, so the key is told by its code. Where Shift is what types a digit
    // (AZERTY), `key` is that digit and it is entered as usual.
    const shifted = e.shiftKey && !/^[1-9]$/.test(e.key) ? /^Digit([1-9])$/.exec(e.code) : null;
    if (shifted) {
      const digit = Number(shifted[1]);
      if (digit === this.#held) this.#release();
      else this.#hold(digit);
    } else if (/^[1-9]$/.test(e.key)) this.#input(Number(e.key));
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") this.#erase();
    else if (e.key === "ArrowUp") this.#move(-1, 0);
    else if (e.key === "ArrowDown") this.#move(1, 0);
    else if (e.key === "ArrowLeft") this.#move(0, -1);
    else if (e.key === "ArrowRight") this.#move(0, 1);
    else if (e.key === "n" || e.key === "N") this.#toggle("notes");
    else if (e.key === "c" || e.key === "C") this.#toggle("colour");
    else if (e.key === "Escape") {
      this.#held = 0;
      this.#select(-1);
    } else return;
    e.preventDefault();
  };

  protected render(): Child {
    const app = this.app;
    const puzzle = app.puzzleOf(this.ref);
    const ref = this.ref;
    const game = this.#game;
    if (!puzzle || !game) return null;
    const paused = this.#paused && !game.isComplete;
    this.#wakeLock.set(!paused && !game.isComplete);
    // Nothing is left to place: all nine are on the board, or the puzzle is solved.
    if (this.#held && (game.isComplete || game.digitCounts()[this.#held]! >= 9)) this.#held = 0;
    this.#board.held = this.#held;
    this.#board.game = game;
    this.#board.selected = this.#selected;
    this.#showTime();

    let footer: Child;
    if (game.isComplete) {
      footer = h("div", { class: "solved" },
        h("p", { class: "big" }, `Solved in ${formatDuration(game.completedElapsedMs ?? 0)}`),
        h("div", { class: "actions" },
          app.seed && typeof ref === "number"
            ? shareResultsButton(() => app.resultsSummary(), true)
            : h("button", { class: "primary", onclick: () => app.openScoresFor(ref) }, app.seed ? "History" : "See scores"),
          typeof ref === "number" || isVariantDayRef(ref)
            ? h("button", { onclick: () => app.openToday() }, "Today's puzzles")
            : [
              h("button", { onclick: () => void app.openEndless({ ...ref, number: ref.number + 1 }) }, `Play #${ref.number + 1}`),
              h("button", { onclick: () => app.openToday() }, `${ref.variant ? variantName(ref.variant) : ENDLESS_LABEL} puzzles`),
            ],
        ),
      );
    } else {
      Object.assign(this.#keypad, { counts: game.digitCounts(), disabled: paused || this.#colourMode, notesMode: this.#notesMode, held: this.#held });
      this.#keypad.update();
      footer = h("div", { class: "pad" },
        this.#keypad,
        h("div", { class: "controls" },
          h("button", { disabled: !game.canUndo || paused, onclick: () => this.#undo() }, "Undo"),
          h("button", { disabled: paused || this.#colourMode, onclick: () => this.#erase() }, "Erase"),
          // In colour mode Clear clears the colours instead of the board, so
          // the column keeps five buttons and fits beside the keypad.
          this.#colourMode
            ? h("button", {
              disabled: !game.hasColours || paused, "aria-label": "Clear colours",
              onclick: () => app.update(this.ref, (g) => g.clearColours(), { a: "clearColours" }),
            }, "Clear")
            : h("button", {
              disabled: !game.canClearAll || paused, "aria-label": "Clear board",
              onclick: () => app.update(this.ref, (g) => g.clearAll(), { a: "clear" }),
            }, "Clear"),
          h("button", {
            class: this.#notesMode && "active", "aria-pressed": String(this.#notesMode),
            onclick: () => this.#toggle("notes"),
          }, "Notes"),
          h("button", {
            class: this.#colourMode && "active", "aria-pressed": String(this.#colourMode),
            onclick: () => this.#toggle("colour"),
          }, "Colours"),
        ),
      );
    }

    return [
      topBar(app.headingOf(ref), () => app.openToday(),
        this.#timer,
        !game.isComplete && !paused && h("button", { class: "link", onclick: () => this.#pause() }, "Pause")),
      h("div", { class: "play-area" },
        h("div", { class: "board-box" },
          this.#board,
          paused && h("div", { class: "paused" },
            h("p", null, "Paused"),
            h("button", { class: "primary", onclick: () => this.#resume() }, "Resume"),
          ),
        ),
        footer,
      ),
    ];
  }
}

customElements.define("sudoku-play", PlayScreen);
