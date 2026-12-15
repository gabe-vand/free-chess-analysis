import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { builtInLook } from "../src/analysis/looks.js";

const content = readFileSync(new URL("../src/content/content.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/analysis/app.js", import.meta.url), "utf8");
const section = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const captureCode = section(content, "  // ---------------------------------------------------------------- theme detection", "  // ---------------------------------------------------------------- lifetime");
const reviewCode = section(app, "// ---------------------------------------------------------------- board theme", "// ---------------------------------------------------------------- support link");
const asset = (name) => `https://lichess1.org/assets/${name}`;
const clone = (v) => JSON.parse(JSON.stringify(v));
/** True when the theme is the built-in board and pieces picked in Settings (default: wood and Merida). */
const isBuiltIn = (theme, board, pieces) => {
  const own = builtInLook(board, pieces);
  return theme.boardImage === own.boardImage && theme.pieceUrl("w", "k") === own.pieceUrl("w", "k");
};

/** A Lichess board/piece selection as content/lichess.js reports it. */
function lichessTheme(name) {
  const pieces = {};
  for (const c of ["w", "b"]) for (const t of ["p", "n", "b", "r", "q", "k"]) pieces[c + t] = asset(`piece/${name}/${c}${t.toUpperCase()}.svg`);
  return { boardUrl: asset(`images/board/${name}.png`), light: "#f0d9b5", dark: "#b58863", pieces };
}

/** The content script's theme capture, on chess.com (site = null) or Lichess (site = theme name). */
function tab(site) {
  let current = site;
  const writes = [];
  const SITE = site == null ? null : { captureTheme: async () => lichessTheme(current) };
  const api = runInNewContext(captureCode + "\n({captureTheme, captureAppearance})", {
    SITE,
    chrome: { storage: { local: { set: async (data) => writes.push(clone(data)) } } },
  });
  return { ...api, writes, choose: (name) => (current = name) };
}

const MINE = { "fgr:board": "lichess", "fgr:pieces": "lichess" };
const OURS = { "fgr:board": "wood4", "fgr:pieces": "merida" };

function review(stored = {}, site = "lichess", ImageImpl = class { set src(value) { this.onerror(); } }) {
  let current;
  const option = {};
  const sel = { boardSel: { querySelector: () => option }, piecesSel: { querySelector: () => option } };
  const api = runInNewContext(reviewCode + "\n({applyTheme, setSource: (value) => { sourceAppearance = value; }})", {
    S: { site }, hasChrome: true,
    chrome: { storage: { onChanged: { addListener() {} } } },
    store: { get: async (key) => stored[key], set: async (key, value) => { stored[key] = value; } },
    $: (q) => sel[q.slice(1)] || {}, t: (key) => key, builtInLook,
    board: { setTheme: (theme) => { current = theme; } },
    document: { createElement: () => ({}) },
    Image: ImageImpl,
  });
  return { ...api, sel, option, current: () => current };
}

test("nothing is captured or stored on chess.com", async () => {
  const page = tab(null);
  assert.equal(await page.captureTheme(), null);
  assert.equal(await page.captureAppearance(), null);
  assert.deepEqual(page.writes, []);
});

test("chess.com games use our board and pieces, whatever an older version saved", async () => {
  const legacy = { boardUrl: "https://assets-themes.chess.com/image/green/200.png", pieceTemplate: "https://images.chesscomfiles.com/chess-themes/pieces/neo/150/{p}.png" };
  const view = review({ "fgr:theme": legacy, ...MINE }, "chesscom");
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current()));
  assert.equal(view.sel.boardSel.value, "lichess");
  assert.equal(view.option.textContent, "piecesLichess (lichessVisitFirst)");
});

test("Lichess reviews use their source snapshot across other tabs, switching away and back, and reopen", async () => {
  const stored = { ...MINE };
  const page = tab("brown");
  const source = await page.captureAppearance();
  assert.equal(source.site, "lichess");
  const view = review(stored);
  view.setSource(source);
  await view.applyTheme();
  assert.equal(view.current().pieceUrl("w", "k"), asset("piece/brown/wK.svg"));
  assert.equal(view.current().boardImage, asset("images/board/brown.png"));
  stored["fgr:themeLichess"] = lichessTheme("blue");
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("images/board/brown.png"));
  Object.assign(stored, OURS);
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current()));
  stored["fgr:board"] = "lichess"; // board only: the pieces stay ours
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("images/board/brown.png"));
  assert.ok(view.current().pieceUrl("w", "k").endsWith("pieces/merida/wK.svg"));
  stored["fgr:pieces"] = "lichess";
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("images/board/brown.png"));
  page.choose("wood");
  view.setSource(await page.captureAppearance());
  await view.applyTheme();
  assert.equal(view.current().pieceUrl("b", "q"), asset("piece/wood/bQ.svg"));
});

test("the board and pieces picked in Settings show; \"My Lichess\" uses the Lichess theme on Lichess games", async () => {
  const stored = { "fgr:board": "blue-marble", "fgr:pieces": "cburnett" };
  const view = review(stored, "chesscom");
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current(), "blue-marble", "cburnett"));
  assert.match(view.current().boardImage, /blue-marble\.jpg$/);
  assert.match(view.current().pieceUrl("b", "n"), /pieces\/cburnett\/bN\.svg$/);
  stored["fgr:board"] = "nonsense";
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current(), "wood4", "cburnett"));
  const lichess = review({ ...stored, ...MINE, "fgr:themeLichess": lichessTheme("brown") });
  await lichess.applyTheme();
  assert.equal(lichess.current().boardImage, asset("images/board/brown.png"));
  assert.equal(lichess.current().pieceUrl("w", "k"), asset("piece/brown/wK.svg"));
  assert.equal(lichess.option.textContent, "piecesLichess");
  stored["fgr:board"] = "glacier";
  await view.applyTheme();
  assert.match(decodeURIComponent(view.current().boardImage), /#7799b0/);
});

test("untrusted Lichess asset URLs are ignored", async () => {
  const bad = lichessTheme("evil");
  bad.boardUrl = "https://lichess.org.evil.example/board.png";
  for (const k of Object.keys(bad.pieces)) bad.pieces[k] = "https://evil.example/" + k + ".svg";
  const view = review({ "fgr:themeLichess": bad, ...MINE });
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current()));
});

test("an older asynchronous theme application cannot undo switching to our look", async () => {
  const value = lichessTheme("brown");
  delete value.light;
  delete value.dark;
  const stored = { "fgr:themeLichess": value, ...MINE };
  let finish;
  let sampling;
  const started = new Promise((resolve) => { sampling = resolve; });
  const view = review(stored, "lichess", class {
    set src(value) { finish = () => this.onerror(); sampling(); }
  });
  const slow = view.applyTheme();
  await started;
  Object.assign(stored, OURS);
  await view.applyTheme();
  assert.ok(isBuiltIn(view.current()));
  finish();
  await slow;
  assert.ok(isBuiltIn(view.current()));
  assert.equal(view.sel.boardSel.value, "wood4");
});

test("reopening a preloaded overlay sends freshly captured styling to its own frame", async () => {
  const page = tab("brown");
  const sent = [];
  let open = true;
  const frame = { focus() {}, isConnected: true, hasAttribute: () => true, contentWindow: { postMessage: (message, origin) => sent.push({ message: clone(message), origin }) } };
  const focus = runInNewContext(section(content, "  async function focusReviewFrame", "  /** Creates the overlay") + "\nfocusReviewFrame", {
    captureAppearance: page.captureAppearance, overlayOpen: () => open, EXT_ORIGIN: "chrome-extension://test",
  });
  await focus(frame);
  page.choose("wood");
  await focus(frame);
  assert.equal(sent[1].message.type, "fgr-review-opened");
  assert.equal(sent[1].message.appearance.value.boardUrl, asset("images/board/wood.png"));
  assert.equal(sent[1].origin, "chrome-extension://test");
  open = false;
  await focus(frame);
  assert.equal(sent.length, 2);
});
