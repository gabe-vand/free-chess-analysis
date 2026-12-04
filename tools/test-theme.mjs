import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const content = readFileSync(new URL("../src/content/content.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/analysis/app.js", import.meta.url), "utf8");
const section = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const captureCode = section(content, "  // ---------------------------------------------------------------- theme detection", "  // ---------------------------------------------------------------- lifetime");
const reviewCode = section(app, "// ---------------------------------------------------------------- board theme", "// ---------------------------------------------------------------- support link");
const asset = (name) => `https://assets-themes.chess.com/image/${name}`;
const clone = (v) => JSON.parse(JSON.stringify(v));

function tab(stored = {}, set = async (data) => Object.assign(stored, clone(data))) {
  let vars = {};
  const body = { backgroundImage: "none", backgroundColor: "rgb(48, 46, 43)", backgroundSize: "cover", backgroundRepeat: "no-repeat", backgroundPosition: "center" };
  const board = {};
  const api = runInNewContext(captureCode + '\n({captureTheme, captureAppearance})', {
    SITE: null, alive: () => true,
    document: { body, querySelector: () => board },
    getComputedStyle: (el) => el === body ? body : { getPropertyValue: (key) => vars[key] || "" },
    chrome: { storage: { local: { get: async (key) => clone({ [key]: stored[key] || null }), set } } },
  });
  function choose(name, prefix = asset(name)) {
    vars = { "--theme-board-style-image": `url('${prefix}/200.png')`, "--theme-board-style-coordinate-color-light": "#EBECD0", "--theme-board-style-coordinate-color-dark": "#739552" };
    for (const c of ["w", "b"]) for (const t of ["p", "n", "b", "r", "q", "k"]) vars[`--theme-piece-set-${c}${t}`] = `url('${prefix}/150/${c}${t}.png')`;
  }
  choose("green");
  return { ...api, choose, body, stored, removePiece: () => delete vars["--theme-piece-set-bk"] };
}

function review(stored = {}, ImageImpl = class { set src(value) { this.onerror(); } }) {
  let current;
  let changed;
  const styles = {};
  const sel = { options: [{}] };
  const api = runInNewContext(reviewCode + '\n({applyTheme, setSource: (value) => { sourceAppearance = value; }, sampleBoardColors})', {
    S: { site: "chesscom" }, hasChrome: true,
    chrome: { storage: { onChanged: { addListener: (fn) => { changed = fn; } } } },
    store: { get: async (key) => stored[key], set: async (key, value) => { stored[key] = value; } },
    $: () => sel, t: (key) => key,
    board: { setTheme: (theme) => { current = theme; } },
    document: { body: { style: { setProperty: (k, v) => { styles[k] = v; } }, classList: { toggle() {} } } },
    Image: ImageImpl,
  });
  return { ...api, styles, sel, current: () => current, changed: (changes) => changed(changes, "local") };
}

test("capture uses the active CSS assets, replacing stale download guesses and background", async () => {
  const page = tab({ "fgr:theme": { board: "blue", pieceTemplate: "old/{p}.png", background: { image: asset("old/bg.png") } } });
  const theme = await page.captureTheme();
  assert.equal(theme.boardUrl, asset("green/200.png"));
  assert.equal(theme.pieces.wk, asset("green/150/wk.png"));
  assert.equal(theme.background.image, null);
  assert.equal(page.stored["fgr:theme"].pieceTemplate, undefined);
  assert.equal(page.stored["fgr:theme"].board, undefined);
});

test("rapid selection changes serialize complete writes and preserve the final choice", async () => {
  const stored = {};
  const writes = [];
  const page = tab(stored, async (data) => {
    await new Promise((resolve) => setTimeout(resolve, writes.length ? 0 : 10));
    writes.push(data["fgr:theme"].boardUrl);
    Object.assign(stored, clone(data));
  });
  const a = page.captureTheme();
  page.choose("blue");
  const b = page.captureTheme();
  page.choose("green");
  await Promise.all([a, b, page.captureTheme()]);
  assert.deepEqual(writes, [asset("green/200.png"), asset("blue/200.png"), asset("green/200.png")]);
  assert.equal(stored["fgr:theme"].pieces.bq, asset("green/150/bq.png"));
});

test("incomplete or untrusted styles never get merged into the saved choice", async () => {
  const page = tab();
  await page.captureTheme();
  page.choose("blue");
  page.removePiece();
  assert.equal(await page.captureTheme(), null);
  page.choose("evil", "https://assets-themes.chess.com.evil.example/image/evil");
  assert.equal(await page.captureTheme(), null);
  assert.equal(page.stored["fgr:theme"].boardUrl, asset("green/200.png"));
});

test("cached assets are captured on reload without resource events", async () => {
  const page = tab();
  page.choose("wood", "https://images.chesscomfiles.com/chess-themes/boards/wood");
  const expected = clone(await page.captureTheme());
  const reloaded = tab(page.stored);
  reloaded.choose("wood", "https://images.chesscomfiles.com/chess-themes/boards/wood");
  assert.deepEqual(clone(await reloaded.captureTheme()), expected);
});

test("an unchanged older tab does not keep overwriting the saved fallback", async () => {
  const stored = {};
  const old = tab(stored);
  await old.captureTheme();
  const newer = tab(stored);
  newer.choose("blue");
  await newer.captureTheme();
  await old.captureTheme();
  assert.equal(stored["fgr:theme"].boardUrl, asset("blue/200.png"));
});

test("reviews use their source snapshot across other tabs, Classic toggles and reopen", async () => {
  const stored = {};
  const page = tab(stored);
  const source = await page.captureAppearance();
  const view = review(stored);
  view.setSource(source);
  await view.applyTheme();
  assert.equal(view.current().pieceUrl("w", "k"), asset("green/150/wk.png"));
  assert.equal(view.current().boardImage, asset("green/200.png"));
  const other = tab(stored);
  other.choose("blue");
  await other.captureTheme();
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("green/200.png"));
  stored["fgr:themeMode"] = "classic";
  await view.applyTheme();
  assert.equal(view.current(), null);
  stored["fgr:themeMode"] = "chesscom";
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("green/200.png"));
  page.choose("wood");
  view.setSource(await page.captureAppearance());
  await view.applyTheme();
  assert.equal(view.current().pieceUrl("b", "q"), asset("wood/150/bq.png"));
});

test("loader reviews support existing saved templates and the new asset host", async () => {
  const view = review({ "fgr:theme": { boardUrl: asset("green/200.png"), pieceTemplate: "https://images.chesscomfiles.com/chess-themes/pieces/neo/150/{p}.png", light: "#eee", dark: "#333" } });
  await view.applyTheme();
  assert.equal(view.current().boardImage, asset("green/200.png"));
  assert.equal(view.current().pieceUrl("w", "n"), "https://images.chesscomfiles.com/chess-themes/pieces/neo/150/wn.png");
});

test("an older asynchronous theme application cannot undo Classic", async () => {
  const page = tab();
  const value = await page.captureTheme();
  delete value.light;
  delete value.dark;
  const stored = { "fgr:theme": value };
  let finish;
  let sampling;
  const started = new Promise((resolve) => { sampling = resolve; });
  const view = review(stored, class {
    set src(value) { finish = () => this.onerror(); sampling(); }
  });
  const slow = view.applyTheme();
  await started;
  stored["fgr:themeMode"] = "classic";
  await view.applyTheme();
  assert.equal(view.current(), null);
  finish();
  await slow;
  assert.equal(view.current(), null);
  assert.equal(view.sel.value, "classic");
});

test("reopening a preloaded overlay sends freshly captured styling to its own frame", async () => {
  const page = tab();
  const sent = [];
  let open = true;
  const frame = { focus() {}, isConnected: true, hasAttribute: () => true, contentWindow: { postMessage: (message, origin) => sent.push({ message: clone(message), origin }) } };
  const focus = runInNewContext(section(content, "  async function focusReviewFrame", "  /** Creates the overlay" ) + '\nfocusReviewFrame', {
    captureAppearance: page.captureAppearance, overlayOpen: () => open, EXT_ORIGIN: "chrome-extension://test",
  });
  await focus(frame);
  page.choose("wood");
  await focus(frame);
  assert.equal(sent[1].message.type, "fgr-review-opened");
  assert.equal(sent[1].message.appearance.value.boardUrl, asset("wood/200.png"));
  assert.equal(sent[1].origin, "chrome-extension://test");
  open = false;
  await focus(frame);
  assert.equal(sent.length, 2);
});
