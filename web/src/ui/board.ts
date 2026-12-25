import { CELLS, colOf, rowOf } from "../core/geometry.ts";
import { COLOUR_NAMES } from "../game/colours.ts";
import type { Game } from "../game/game.ts";
import { cellDecor, cellLabel, cellView, layoutClass } from "./cell-view.ts";
import { type Child, Component, h } from "./dom.ts";

/**
 * `<sudoku-board>`: the 9x9 grid for a {@link Game}, highlighting the selected
 * cell, its peers, cells with the same digit and conflicts. A variant's
 * layout (the game's) is drawn too: shaded diagonals, jigsaw region borders,
 * or killer cages with their sums (see {@link cellDecor}); peers and
 * conflicts follow its units and cages. Set `game` and
 * `selected` (`-1` for none); clicking a cell fires `cell-select` with the
 * cell's index as `detail`. While `held` is a digit (number hold, see
 * `PlayScreen`), the cells with that digit are the ones marked `same`, instead
 * of those matching the selected cell.
 *
 * The admin replay viewer shows the same board read-only: set `readOnly`
 * (no `cell-select`, no pointer cursor), `hideDigits` (see {@link cellView})
 * and `changed` (the cell the last action changed, `-1` for none).
 */
export class SudokuBoard extends Component {
  #game: Game | null = null;
  #selected = -1;
  #held = 0;
  #readOnly = false;
  #hideDigits = false;
  #changed = -1;

  constructor() {
    super();
    this.addEventListener("click", (e) => {
      if (this.#readOnly) return;
      const cell = (e.target as Element).closest<HTMLElement>("[data-index]");
      if (cell) this.dispatchEvent(new CustomEvent("cell-select", { detail: Number(cell.dataset.index), bubbles: true }));
    });
  }

  set game(game: Game) {
    this.#game = game;
    if (this.isConnected) this.update();
  }

  set selected(index: number) {
    this.#selected = index;
    if (this.isConnected) this.update();
  }

  set held(digit: number) {
    this.#held = digit;
    if (this.isConnected) this.update();
  }

  set readOnly(readOnly: boolean) {
    this.#readOnly = readOnly;
    this.classList.toggle("read-only", readOnly);
  }

  set hideDigits(hide: boolean) {
    this.#hideDigits = hide;
    if (this.isConnected) this.update();
  }

  set changed(index: number) {
    this.#changed = index;
    if (this.isConnected) this.update();
  }

  protected render(): Child {
    const game = this.#game;
    if (!game) return null;
    const { board, layout } = game;
    const selected = this.#selected;
    const conflicts = new Set(board.conflicts(layout));
    const wrongCages = new Set(board.wrongCages(layout));
    const selectedPeers = new Set(selected >= 0 ? layout.peers[selected] : []);
    const held = this.#held;
    const matchDigit = held || (selected >= 0 ? board.get(selected) : 0);
    const cells: HTMLElement[] = [];
    for (let i = 0; i < CELLS; i++) {
      const r = rowOf(i);
      const c = colOf(i);
      const value = board.get(i);
      const view = cellView(game, i, this.#hideDigits);
      const colour = game.colours.get(i);
      const decor = cellDecor(layout, i);
      cells.push(h("div", {
        class: [
          "cell", `r${r}`, `c${c}`, ...decor.classes,
          board.isGiven(i) && "given",
          selectedPeers.has(i) && "peer",
          matchDigit !== 0 && value === matchDigit && (held !== 0 || i !== selected) && "same",
          i === selected && "selected",
          conflicts.has(i) && "conflict",
          i === this.#changed && "changed",
          colour !== 0 && `colour-${colour}`,
        ],
        role: "gridcell",
        "aria-label": `Row ${r + 1} column ${c + 1}, ${decor.label ? `${decor.label}, ` : ""}${cellLabel(view)}${colour !== 0 ? `, ${COLOUR_NAMES[colour]}` : ""}`,
        "data-index": i,
      },
      decor.sum !== null && h("span", { class: ["cage-sum", wrongCages.has(layout.cageOf[i]!) && "wrong"], "aria-hidden": "true" }, String(decor.sum)),
      view.kind === "notes" ? h("div", { class: "notes" }, view.marks.map((m) => h("span", null, m))) : view.text,
      ));
    }
    return h("div", { class: ["board", layoutClass(layout), game.isComplete && "solved"], role: "grid", "aria-label": "Sudoku board" }, cells);
  }
}

/** How long a keypad number must be pressed to hold it. */
export const LONG_PRESS_MS = 450;

/**
 * `<sudoku-keypad>`: digit buttons 1-9, each showing how many are left to
 * place. Set `counts` (from `Game.digitCounts()`), `disabled` and `notesMode`
 * (digits stay usable in notes mode even when all nine are placed). Fires
 * `digit` with the digit as `detail`.
 *
 * With `holdable` set, pressing a number for {@link LONG_PRESS_MS} (touch or
 * mouse), or opening its context menu (right click, the menu key, assistive
 * technology), fires `hold` with the digit instead, and the release of that
 * press fires nothing. Sliding off the key first cancels it. `held` is the
 * digit marked as held, 0 for none.
 */
export class SudokuKeypad extends Component {
  counts: number[] = new Array(10).fill(0);
  disabled = false;
  notesMode = false;
  holdable = false;
  held = 0;
  /** The long press being timed. Kept here, not on a button, which a re-render replaces. */
  #press: ReturnType<typeof setTimeout> | undefined;
  /** Set once a press has held a digit, so the click its release may fire is ignored. */
  #swallowClick = false;

  constructor() {
    super();
    // A mouse released after a re-render lands on a new button, not the pressed one.
    this.addEventListener("pointerup", () => this.#cancelPress());
  }

  #cancelPress(): void {
    clearTimeout(this.#press);
  }

  #hold(digit: number): void {
    this.#cancelPress();
    this.#swallowClick = true;
    this.dispatchEvent(new CustomEvent("hold", { detail: digit, bubbles: true }));
  }

  #startPress(e: PointerEvent, digit: number): void {
    this.#swallowClick = false;
    this.#cancelPress();
    if (!this.holdable || e.button !== 0) return;
    this.#press = setTimeout(() => {
      // Not once the pad has left the screen.
      if (this.isConnected) this.#hold(digit);
    }, LONG_PRESS_MS);
  }

  /** A touch stays with the key it started on, so sliding off it has to be measured. */
  #trackPress(e: PointerEvent): void {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) this.#cancelPress();
  }

  #click(e: MouseEvent, digit: number): void {
    // `detail` is 0 for a click from the keyboard or assistive technology, which is never the end of a long press.
    if (this.#swallowClick && e.detail !== 0) this.#swallowClick = false;
    else this.dispatchEvent(new CustomEvent("digit", { detail: digit, bubbles: true }));
  }

  protected render(): Child {
    const cancel = (): void => this.#cancelPress();
    return h("div", { class: "keypad" }, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
      const left = 9 - this.counts[d]!;
      const held = this.held === d;
      return h("button", {
        class: held && "held",
        disabled: this.disabled || (left <= 0 && !this.notesMode),
        "aria-label": `${d}, ${left} left${held ? ", held" : ""}`,
        "aria-pressed": held && "true",
        "aria-description": this.holdable && (held ? `Press to release, or Shift+${d}` : `Long press to hold, or Shift+${d}`),
        onclick: (e: MouseEvent) => this.#click(e, d),
        onpointerdown: (e: PointerEvent) => this.#startPress(e, d),
        onpointermove: (e: PointerEvent) => this.#trackPress(e),
        onpointerup: cancel,
        onpointercancel: cancel,
        onpointerleave: cancel,
        oncontextmenu: (e: Event) => {
          if (!this.holdable) return;
          e.preventDefault();
          this.#hold(d);
        },
      }, String(d), h("span", { class: "left" }, left > 0 ? String(left) : ""));
    }));
  }
}

customElements.define("sudoku-board", SudokuBoard);
customElements.define("sudoku-keypad", SudokuKeypad);
