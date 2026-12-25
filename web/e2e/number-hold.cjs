// End-to-end check of number hold (docs/WEB.md, "What it does") in a real browser with a touch screen, at phone
// size, in serverless seed play so it needs no server, against the production bundle on a plain static file server:
//
//   (cd web && npm run build)
//   (cd web/dist && python3 -m http.server 8090) &
//   node web/e2e/number-hold.cjs http://localhost:8090/ [screenshot dir]
//
// Holds numbers with real touches: a long press (which enters nothing, selects no text and opens no menu), sliding
// off the key, taps on empty, filled and given cells, Notes, releasing and switching, undo, the mouse, right click,
// Shift and a number, Colours, the release once all nine are placed, the replay, and screenshots in light and dark.
const { chromium } = require("playwright");

const base = new URL(process.argv[2] || "http://localhost:8090/").href;
const shots = process.argv[3];

function check(condition, message) {
  if (!condition) throw new Error("FAILED: " + message);
  console.log("ok - " + message);
}

/** Backtracking solver over 81 digits (0 = empty). */
function solve(grid) {
  const i = grid.indexOf(0);
  if (i < 0) return true;
  const r = Math.floor(i / 9), c = i % 9;
  for (let d = 1; d <= 9; d++) {
    let ok = true;
    for (let k = 0; k < 9 && ok; k++) {
      const br = 3 * Math.floor(r / 3) + Math.floor(k / 3), bc = 3 * Math.floor(c / 3) + (k % 3);
      if (grid[r * 9 + k] === d || grid[k * 9 + c] === d || grid[br * 9 + bc] === d) ok = false;
    }
    if (!ok) continue;
    grid[i] = d;
    if (solve(grid)) return true;
  }
  grid[i] = 0;
  return false;
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);

  await page.goto(base);
  await page.getByText("There's no Sudoku server here", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Generate", exact: true }).tap();
  await page.getByRole("button", { name: "Start playing", exact: true }).tap();
  await page.locator(".puzzles").waitFor();

  await page.getByRole("button", { name: "About" }).tap();
  await page.getByRole("button", { name: "How Daily works" }).tap();
  const help = page.getByRole("dialog", { name: "How Daily works" });
  await help.waitFor();
  check((await help.innerText()).includes("Number hold"), "the Daily explainer mentions number hold");
  await help.getByRole("button", { name: "Got it" }).tap();
  await page.getByRole("button", { name: "‹ Back", exact: true }).tap();
  await page.locator(".puzzles li button").first().tap();

  const cells = page.locator("[role=gridcell]");
  await cells.first().waitFor();
  const content = async (i) => (await cells.nth(i).getAttribute("aria-label")).split(", ")[1];
  const readGrid = async () => (await cells.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").split(", ")[1]))).map((c) => Number(c) || 0);
  const grid = await readGrid();
  const solution = grid.slice();
  check(solve(solution), "puzzle has a solution");
  const empties = grid.flatMap((d, i) => (d === 0 ? [i] : []));
  const given = grid.findIndex((d) => d !== 0);
  const missing = (d) => empties.filter((i) => solution[i] === d);
  // The digit with the most squares to fill, and two others.
  const [digit, other, third] = [1, 2, 3, 4, 5, 6, 7, 8, 9].sort((a, b) => missing(b).length - missing(a).length);
  check(missing(digit).length >= 4 && missing(third).length >= 1, `there is room to play with ${digit}, ${other} and ${third}`);

  const key = (d) => page.locator(".keypad button").nth(d - 1);
  const held = () => page.locator(".keypad button.held").evaluateAll((els) => els.map((e) => Number(e.firstChild.textContent)));
  const isHeld = async (d, message) => check((await held()).join() === (d ? String(d) : ""), `${message} (held: ${(await held()).join() || "none"})`);
  /** A cell's pencil marks as one string (the label reads a cell with notes as empty). */
  const notesOf = async (i) => (await cells.nth(i).locator(".notes span").allInnerTexts()).join("");
  const hasClass = async (i, name) => (await cells.nth(i).getAttribute("class")).split(" ").includes(name);
  const same = () => cells.evaluateAll((els) => els.flatMap((e, i) => (e.classList.contains("same") ? [i] : [])));
  const having = async (d) => (await readGrid()).flatMap((v, i) => (v === d ? [i] : []));
  const centre = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
  };
  const touch = (type, point) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : [] });
  /** A real finger held still on the key, well past the 450 ms threshold. */
  const longPress = async (d, ms = 900) => {
    await touch("touchStart", await centre(key(d)));
    await page.waitForTimeout(ms);
    await touch("touchEnd");
    await page.waitForTimeout(100);
  };

  // Menus that would have opened: a `contextmenu` nothing cancelled.
  await page.evaluate(() => {
    window.menus = 0;
    window.addEventListener("contextmenu", (e) => {
      if (!e.defaultPrevented) window.menus++;
    });
  });

  await cells.nth(missing(third)[0]).tap();
  await key(digit).tap();
  check(await content(missing(third)[0]) === String(digit), "a short tap on a number enters it, as before");
  await page.getByRole("button", { name: "Undo" }).tap();

  await longPress(digit);
  await isHeld(digit, "a long touch holds the number");
  check(await content(missing(third)[0]) === "empty", "the long press enters nothing in the selected cell");
  check(await key(digit).getAttribute("aria-pressed") === "true" && (await key(digit).getAttribute("aria-label")).endsWith(", held"), "the held key is pressed and says so");
  check((await page.evaluate(() => getSelection().toString())) === "" && (await page.evaluate(() => window.menus)) === 0, "no text is selected and no menu opens");
  check((await same()).join() === (await having(digit)).join(), "every cell with the held number is highlighted");

  // Sliding off the key before the threshold holds nothing.
  const start = await centre(key(other));
  await touch("touchStart", start);
  await page.waitForTimeout(100);
  await touch("touchMove", { x: start.x, y: start.box.y - 30 });
  await page.waitForTimeout(800);
  await touch("touchEnd");
  await isHeld(digit, "sliding off a key cancels its long press");

  const [a, b, c] = missing(digit);
  await cells.nth(a).tap();
  check(await content(a) === String(digit) && await hasClass(a, "selected"), "a tap on an empty cell places the held number and selects it");
  check((await same()).includes(a), "the placed cell is highlighted too");
  await cells.nth(given).tap();
  check(await content(given) === String(grid[given]) && await hasClass(given, "selected"), "a given is only selected");
  check((await same()).join() === (await having(digit)).join(), "the highlight stays on the held number whatever is selected");
  await page.getByRole("button", { name: "Undo" }).tap();
  check(await content(a) === "empty", "undo takes back a held placement");
  await isHeld(digit, "undo keeps the hold");

  // A filled cell is never overwritten.
  await key(other).tap();
  await isHeld(other, "a short tap on another number moves the hold");
  const filled = missing(other)[0];
  await cells.nth(filled).tap();
  check(await content(filled) === String(other), "the newly held number is placed");
  await longPress(digit);
  await isHeld(digit, "a long press on another number moves the hold");
  await cells.nth(filled).tap();
  check(await content(filled) === String(other) && await hasClass(filled, "selected"), "a filled cell is selected, not overwritten");
  await longPress(digit);
  await isHeld(digit, "a long press on the held key keeps it held");

  // Notes.
  await page.locator(".controls button", { hasText: /^Notes$/ }).tap();
  await isHeld(digit, "Notes keeps the hold");
  await cells.nth(b).tap();
  check(await notesOf(b) === String(digit) && await content(b) === "empty", "with Notes on, a tap adds the note");
  await cells.nth(b).tap();
  check(await notesOf(b) === "", "and another takes it away");
  await cells.nth(b).tap();
  await page.locator(".controls button", { hasText: /^Notes$/ }).tap();

  await key(digit).tap();
  await isHeld(0, "a short tap on the held key releases it");
  await cells.nth(c).tap();
  check(await content(c) === "empty", "without a hold, a tap only selects");

  // Mouse, right click and keyboard.
  const at = await centre(key(digit));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await isHeld(digit, "a long mouse press holds the number");
  check(await content(c) === "empty", "releasing the mouse enters nothing");
  await key(digit).tap();
  await key(other).click({ button: "right" });
  await isHeld(other, "a right click holds the number");
  check((await page.evaluate(() => window.menus)) === 0, "and opens no menu");
  await page.keyboard.press(`Shift+Digit${digit}`);
  await isHeld(digit, "Shift and a number holds it");
  await page.keyboard.press(`Shift+Digit${digit}`);
  await isHeld(0, "and releases it again");

  // Colours.
  await longPress(digit);
  await page.locator(".controls button", { hasText: /^Colours$/ }).tap();
  await isHeld(0, "Colours releases the hold");
  await page.locator(".controls button", { hasText: /^Colours$/ }).tap();

  // Screenshots of a hold, in both themes.
  await longPress(digit);
  await cells.nth(a).tap();
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    const style = await key(digit).evaluate((e) => getComputedStyle(e).backgroundColor);
    const plain = await key(third).evaluate((e) => getComputedStyle(e).backgroundColor);
    check(style !== plain, `the held key stands out in the ${scheme} theme (${style} on ${plain})`);
    if (shots) await page.screenshot({ path: `${shots}/${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
  check(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight), "the screen still does not scroll");

  // All nine placed releases it.
  for (const i of missing(digit)) {
    if (await content(i) !== String(digit)) {
      await isHeld(digit, "still held with some to place");
      await cells.nth(i).tap();
    }
  }
  check((await having(digit)).length === 9, `all nine ${digit}s are placed`);
  await isHeld(0, "the hold is released once all nine are placed");
  check(await key(digit).isDisabled(), "and the key is off, as before");

  // The replay holds ordinary actions only.
  const replay = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes("games")).flatMap(([, v]) => Object.values(JSON.parse(v)).flatMap((g) => g.replay ?? [])));
  const places = replay.filter((e) => e.a === "place" && e.d === digit).map((e) => e.c);
  check(missing(digit).every((i) => places.includes(i)), "held placements are logged as place");
  check(replay.some((e) => e.a === "noteAdd" && e.c === b) && replay.some((e) => e.a === "noteRemove" && e.c === b), "held notes are logged as noteAdd and noteRemove");

  check(errors.length === 0, "no page errors " + errors.join("; "));
  await browser.close();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
