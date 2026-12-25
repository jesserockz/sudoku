// Number hold on the play screen (docs/WEB.md, "What it does"): the real keypad, board and PlayScreen over a real
// controller, on the small DOM in fake-dom.ts.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { AppStorage } from "../src/data/app-storage.ts";
import { SudokuRepository } from "../src/data/repository.ts";
import { MemoryStore } from "../src/data/store.ts";
import { seedSettings } from "../src/serverless/seed.ts";
import { SeedRepository } from "../src/serverless/seed-repository.ts";
import { AppController, type Host } from "../src/ui/controller.ts";
import { type FakeElement, fire, installDom } from "./fake-dom.ts";

const dom = installDom();
const { LONG_PRESS_MS, SudokuKeypad } = await import("../src/ui/board.ts");
const { PlayScreen } = await import("../src/ui/play.ts");
const { helpDialog } = await import("../src/ui/help.ts");

const NOW = Date.parse("2026-10-27T01:00:00Z");

async function controller(): Promise<AppController> {
  const host: Host = {
    location: { hash: "", pathname: "/", search: "", origin: "http://localhost" } as Location,
    history: { replaceState: () => {} } as unknown as History,
    baseUri: () => "http://localhost/",
    isVisible: () => true,
    nowMs: () => NOW,
    wallMs: () => NOW,
    reloadPage: () => {},
  };
  const store = new MemoryStore();
  const repo = new SudokuRepository(new AppStorage(store), "http://localhost/auth/callback", "", () => NOW);
  const seeds = new SeedRepository(store, () => NOW);
  await seeds.use(seedSettings("test-secret-0123456789"));
  const c = new AppController(repo, seeds, host);
  c.start();
  for (let i = 0; i < 500 && c.phase.kind !== "ready"; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(c.phase.kind, "ready");
  return c;
}

/** The play screen of Daily puzzle 1, with helpers that act on it as a player would. */
async function play(t: TestContext) {
  const app = await controller();
  app.openPuzzle(1);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const screen = document.createElement("sudoku-play") as InstanceType<typeof PlayScreen>;
  screen.app = app;
  screen.ref = 1;
  const update = (): void => screen.update();
  app.addEventListener("change", update);
  dom.body.append(screen as unknown as FakeElement);
  t.after(() => {
    app.removeEventListener("change", update);
    (screen as unknown as FakeElement).remove();
  });
  const root = screen as unknown as FakeElement;
  const game = () => app.gameOf(1)!;
  const givens = app.puzzle(1)!.givens;
  const solution = solve([...givens].map(Number));
  const empties = [...givens].flatMap((d, i) => (d === "0" ? [i] : []));
  const given = [...givens].findIndex((d) => d !== "0");
  const key = (d: number) => root.all("keypad")[0]!.elements[d - 1]!;
  const cell = (i: number) => root.all("cell")[i]!;
  const tap = (i: number) => fire(cell(i), "click", { detail: 1 });
  const press = (d: number) => {
    const button = key(d);
    fire(button, "pointerdown", { button: 0 });
    fire(button, "pointerup");
    fire(button, "click", { detail: 1 });
  };
  const longPress = (d: number) => {
    fire(key(d), "pointerdown", { button: 0 });
    t.mock.timers.tick(LONG_PRESS_MS);
    // The release lands on the button the re-render put there.
    fire(key(d), "pointerup");
    fire(key(d), "click", { detail: 1 });
  };
  const type = (k: string, more: Record<string, unknown> = {}) => fire(dom.window, "keydown", { key: k, code: "", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...more });
  const shift = (d: number) => type("!", { code: `Digit${d}`, shiftKey: true });
  const button = (name: string) => root.tags("button").find((b) => b.textContent === name)!;
  const held = () => root.all("held").map((b) => Number(b.textContent[0]));
  const same = () => root.all("cell").flatMap((c, i) => (c.classList.contains("same") ? [i] : []));
  const having = (d: number) => [...game().board.toCompactString()].flatMap((v, i) => (v === String(d) ? [i] : []));
  const selected = () => root.all("cell").findIndex((c) => c.classList.contains("selected"));
  const actions = () => game().replay.map((e) => e.a);
  /** A digit with at least two squares left to fill. */
  const digit = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((d) => empties.filter((i) => solution[i] === d).length >= 2)!;
  const other = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((d) => d !== digit && empties.some((i) => solution[i] === d))!;
  return { app, screen: root, game, solution, empties, given, key, cell, tap, press, longPress, type, shift, button, held, same, having, selected, actions, digit, other };
}

function solve(grid: number[]): number[] {
  const fill = (): boolean => {
    const i = grid.indexOf(0);
    if (i < 0) return true;
    const r = Math.floor(i / 9), c = i % 9;
    for (let d = 1; d <= 9; d++) {
      let ok = true;
      for (let k = 0; k < 9 && ok; k++) {
        const box = 3 * Math.floor(r / 3) + Math.floor(k / 3);
        const col = 3 * Math.floor(c / 3) + (k % 3);
        if (grid[r * 9 + k] === d || grid[k * 9 + c] === d || grid[box * 9 + col] === d) ok = false;
      }
      if (!ok) continue;
      grid[i] = d;
      if (fill()) return true;
    }
    grid[i] = 0;
    return false;
  };
  assert.ok(fill());
  return grid;
}

test("a long press holds a number, without entering it, and marks its key and cells", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.tap(e1);
  fire(p.key(p.digit), "pointerdown", { button: 0 });
  t.mock.timers.tick(LONG_PRESS_MS - 1);
  assert.deepEqual(p.held(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(p.held(), [p.digit]);
  fire(p.key(p.digit), "pointerup");
  fire(p.key(p.digit), "click", { detail: 1 });
  assert.equal(p.game().board.get(e1), 0);
  assert.deepEqual(p.held(), [p.digit]);
  assert.equal(p.key(p.digit).getAttribute("aria-pressed"), "true");
  assert.match(p.key(p.digit).getAttribute("aria-label")!, /, held$/);
  assert.equal(p.key(p.digit).getAttribute("aria-description"), `Press to release, or Shift+${p.digit}`);
  assert.equal(p.key(p.other).getAttribute("aria-pressed"), null);
  assert.doesNotMatch(p.key(p.other).getAttribute("aria-label")!, /held/);
  assert.equal(p.key(p.other).getAttribute("aria-description"), `Long press to hold, or Shift+${p.other}`);
  assert.deepEqual(p.same(), p.having(p.digit));
  // Whatever is selected, the selected cell of that digit included.
  const givenWith = p.having(p.digit)[0]!;
  p.tap(givenWith);
  assert.deepEqual(p.same(), p.having(p.digit));
  p.tap(p.given);
  assert.deepEqual(p.same(), p.having(p.digit));
});

test("a tap on an empty cell places the held number; filled and given cells are only selected", async (t) => {
  const p = await play(t);
  const [first, second] = p.empties.filter((i) => p.solution[i] === p.digit) as [number, number];
  const filled = p.empties.find((i) => p.solution[i] === p.other)!;
  p.tap(filled);
  p.press(p.other);
  p.longPress(p.digit);
  p.tap(first);
  assert.equal(p.game().board.get(first), p.digit);
  assert.equal(p.selected(), first);
  assert.ok(p.same().includes(first));
  p.tap(filled);
  assert.equal(p.game().board.get(filled), p.other);
  assert.equal(p.selected(), filled);
  p.tap(p.given);
  assert.equal(p.selected(), p.given);
  // A second tap on a placed digit does not take it out.
  p.tap(first);
  assert.equal(p.game().board.get(first), p.digit);
  assert.deepEqual(p.actions().filter((a) => a === "place" || a === "erase"), ["place", "place"]);
  fire(p.button("Undo"), "click");
  assert.equal(p.game().board.get(first), 0);
  assert.deepEqual(p.held(), [p.digit]);
  p.tap(second);
  assert.equal(p.game().board.get(second), p.digit);
});

test("with Notes on, a tap toggles the held number as a note", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.longPress(p.digit);
  fire(p.button("Notes"), "click");
  assert.deepEqual(p.held(), [p.digit]);
  p.tap(e1);
  assert.ok(p.game().notes.has(e1, p.digit));
  p.tap(e1);
  assert.ok(!p.game().notes.has(e1, p.digit));
  assert.deepEqual(p.actions().filter((a) => a.startsWith("note") && a !== "notes"), ["noteAdd", "noteRemove"]);
  assert.equal(p.game().board.get(e1), 0);
});

test("a short tap releases the held key, and a tap or long press on another moves the hold", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.tap(e1);
  p.longPress(p.digit);
  p.longPress(p.digit);
  assert.deepEqual(p.held(), [p.digit]);
  p.press(p.other);
  assert.deepEqual(p.held(), [p.other]);
  assert.equal(p.game().board.get(e1), 0);
  p.longPress(p.digit);
  assert.deepEqual(p.held(), [p.digit]);
  p.press(p.digit);
  assert.deepEqual(p.held(), []);
  assert.equal(p.game().board.get(e1), 0);
  // Without a hold a short press enters the digit as before.
  p.press(p.digit);
  assert.equal(p.game().board.get(e1), p.digit);
});

test("sliding off, leaving or a cancelled pointer stops the long press; only the main button starts one", async (t) => {
  const p = await play(t);
  const wait = () => t.mock.timers.tick(LONG_PRESS_MS);
  const down = (more: Record<string, unknown> = { button: 0 }) => fire(p.key(p.digit), "pointerdown", more);
  for (const [x, y] of [[-1, 5], [11, 5], [5, -1], [5, 11]]) {
    down();
    fire(p.key(p.digit), "pointermove", { clientX: x, clientY: y });
    wait();
    assert.deepEqual(p.held(), [], `${x},${y}`);
  }
  for (const type of ["pointerleave", "pointercancel", "pointerup"]) {
    down();
    fire(p.key(p.digit), type);
    wait();
    assert.deepEqual(p.held(), [], type);
  }
  // A release on the pad itself, as when a re-render swapped the button under a mouse.
  down();
  fire(p.screen.all("keypad")[0]!.parent!, "pointerup");
  wait();
  assert.deepEqual(p.held(), []);
  down({ button: 2 });
  wait();
  assert.deepEqual(p.held(), []);
  // Moving within the key does not cancel.
  down();
  fire(p.key(p.digit), "pointermove", { clientX: 5, clientY: 5 });
  wait();
  assert.deepEqual(p.held(), [p.digit]);
});

test("the click after a long press is ignored once; keyboard activation never is", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.tap(e1);
  fire(p.key(p.digit), "pointerdown", { button: 0 });
  t.mock.timers.tick(LONG_PRESS_MS);
  // Activated from the keyboard or a screen reader (detail 0): a press, so it releases.
  fire(p.key(p.digit), "click", { detail: 0 });
  assert.deepEqual(p.held(), []);
  // The next pointer press starts afresh.
  p.press(p.digit);
  assert.equal(p.game().board.get(e1), p.digit);
});

test("the context menu holds the number instead of opening", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.tap(e1);
  fire(p.key(p.digit), "pointerdown", { button: 0 });
  const menu = fire(p.key(p.digit), "contextmenu");
  assert.ok(menu.defaultPrevented);
  assert.deepEqual(p.held(), [p.digit]);
  t.mock.timers.tick(LONG_PRESS_MS);
  fire(p.key(p.digit), "click", { detail: 1 });
  assert.deepEqual(p.held(), [p.digit]);
  assert.equal(p.game().board.get(e1), 0);
});

test("Shift and a number holds, moves and releases it; typed digits are unchanged", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.tap(e1);
  const e = p.shift(p.digit);
  assert.ok(e.defaultPrevented);
  assert.deepEqual(p.held(), [p.digit]);
  p.shift(p.other);
  assert.deepEqual(p.held(), [p.other]);
  p.shift(p.other);
  assert.deepEqual(p.held(), []);
  p.shift(p.other);
  p.type(String(p.digit));
  assert.equal(p.game().board.get(e1), p.digit);
  assert.deepEqual(p.held(), [p.other]);
  // Where Shift types the digit (AZERTY), it is entered, not held.
  p.type(String(p.digit), { code: `Digit${p.digit}`, shiftKey: true });
  assert.equal(p.game().board.get(e1), 0);
  assert.deepEqual(p.held(), [p.other]);
  // Other shifted keys are left alone.
  assert.ok(!p.type("Q", { code: "KeyQ", shiftKey: true }).defaultPrevented);
  p.type("Escape");
  assert.deepEqual(p.held(), []);
  assert.equal(p.selected(), -1);
});

test("Colours releases the hold and blocks holding; turning it off does not bring it back", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.longPress(p.digit);
  fire(p.button("Colours"), "click");
  assert.deepEqual(p.held(), []);
  p.shift(p.digit);
  fire(p.key(p.digit), "contextmenu");
  assert.deepEqual(p.held(), []);
  p.tap(e1);
  assert.equal(p.game().board.get(e1), 0);
  assert.equal(p.game().colours.get(e1), 1);
  fire(p.button("Colours"), "click");
  assert.deepEqual(p.held(), []);
});

test("pausing keeps the hold but blocks placing and new holds", async (t) => {
  const p = await play(t);
  const [e1] = p.empties as [number];
  p.longPress(p.digit);
  fire(p.button("Pause"), "click");
  p.tap(e1);
  assert.equal(p.game().board.get(e1), 0);
  p.shift(p.other);
  assert.deepEqual(p.held(), [p.digit]);
  fire(p.button("Resume"), "click");
  p.tap(e1);
  assert.equal(p.game().board.get(e1), p.digit);
});

test("placing all nine releases the hold, and a finished number can't be held", async (t) => {
  const p = await play(t);
  const cells = p.empties.filter((i) => p.solution[i] === p.digit);
  p.longPress(p.digit);
  for (const i of cells.slice(0, -1)) p.tap(i);
  assert.deepEqual(p.held(), [p.digit]);
  p.tap(cells.at(-1)!);
  assert.deepEqual(p.held(), []);
  assert.equal(p.same().includes(cells[0]!), true); // the selected cell's matching digits, as usual
  assert.equal(p.same().includes(cells.at(-1)!), false);
  p.shift(p.digit);
  assert.deepEqual(p.held(), []);
  fire(p.button("Notes"), "click");
  fire(p.key(p.digit), "contextmenu");
  assert.deepEqual(p.held(), []);
});

test("solving ends the hold, and nothing is held on a finished puzzle", async (t) => {
  const p = await play(t);
  const last = p.empties.at(-1)!;
  const unfinished = p.empties.find((i) => p.solution[i] !== p.solution[last])!;
  for (const i of p.empties.filter((i) => i !== unfinished)) {
    p.tap(i);
    p.type(String(p.solution[i]));
  }
  p.longPress(p.solution[unfinished]!);
  p.tap(unfinished);
  assert.ok(p.game().isComplete);
  assert.equal(p.screen.all("keypad").length, 0);
  p.shift(p.other);
  assert.deepEqual(p.same(), p.having(p.solution[unfinished]!).filter((i) => i !== unfinished));
});

test("a long press does nothing once the pad has left the screen", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keypad = new SudokuKeypad();
  const root = keypad as unknown as FakeElement;
  let holds = 0;
  keypad.holdable = true;
  keypad.addEventListener("hold", () => holds++);
  dom.body.append(root);
  fire(root.elements[0]!.elements[0]!, "pointerdown", { button: 0 });
  root.remove();
  t.mock.timers.tick(LONG_PRESS_MS);
  assert.equal(holds, 0);
});

test("a keypad that isn't holdable (Learn) behaves as a plain keypad", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keypad = new SudokuKeypad();
  const root = keypad as unknown as FakeElement;
  const events: string[] = [];
  for (const type of ["digit", "hold"]) keypad.addEventListener(type, () => events.push(type));
  dom.body.append(root);
  t.after(() => root.remove());
  const key = root.elements[0]!.elements[0]!;
  assert.equal(key.getAttribute("aria-description"), null);
  fire(key, "pointerdown", { button: 0 });
  t.mock.timers.tick(LONG_PRESS_MS);
  assert.ok(!fire(key, "contextmenu").defaultPrevented);
  fire(key, "click", { detail: 1 });
  assert.deepEqual(events, ["digit"]);
});

test("the Daily, Endless and Variants explainers mention number hold", async () => {
  const app = await controller();
  for (const topic of ["daily", "endless", "variants"] as const) {
    const text = (helpDialog(app, topic) as unknown as FakeElement).textContent;
    assert.match(text, /Number hold: in a puzzle, press and hold a number on the pad \(or press Shift and the number\)/, topic);
    assert.doesNotMatch(text, /\u2014/);
  }
});
