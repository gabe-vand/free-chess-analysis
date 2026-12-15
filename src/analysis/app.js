import { Chess } from "../lib/chess.js";
import { Board, defaultPieceUrl } from "./board.js";
import { builtInLook } from "./looks.js";
import { iconSvg, COLORS } from "./icons.js";
import { playSound } from "./sounds.js";
import { createWorkerEngine } from "../core/engine.js";
import { gameFromPgn, materialBalance, uciLineToSan } from "../core/game.js";
import { evaluateGame, classifyGame, summarize, makeBook, ANALYSIS_VERSION } from "../core/analyzer.js";
import { LABELS, CLASSES, winProb, terminalEval, evalFromEngine, blendAccuracy } from "../core/classify.js";
import { coachComment, describeMove } from "../core/coach.js";
import { parseGameUrl, fetchGame, recentGames, gameFromArchive } from "../core/chesscom.js";
import { parseLichessUrl, fetchLichessGame, recentLichessGames, gameFromLichessJson } from "../core/lichess.js";
import { t } from "../i18n.js"; // also translates the page's static text (data-i18n)

// Move classes in the UI language (LABELS in core/classify.js is the English original).
const clsLabel = (cls) => t("cls_" + cls);
// The coach's explanations (core/coach.js) are English only. They're shown as they are in every
// language, but only spliced into a sentence of the UI's own when the UI is English too.
const UI_ENGLISH = /^en\b/.test(t("langCode"));

const ENGINE_URL = new URL("../engine/stockfish-19-lite-single.js", import.meta.url).href;
const $ = (sel) => document.querySelector(sel);

// ---------------------------------------------------------------- in-place panel updates
// The coach, engine lines, move list, key moments and best-move label are redrawn many times
// a second while Stockfish runs. Replacing their HTML outright destroys the button under the
// mouse between press and release, so the click is lost. Assigning innerHTML to a "live"
// container instead updates it in place: nodes that keep their shape survive, with only
// changed text and attributes rewritten.
function morph(cur, next) {
  if (cur.nodeType !== next.nodeType || cur.nodeName !== next.nodeName) return cur.replaceWith(next);
  if (cur.nodeType !== Node.ELEMENT_NODE) {
    if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue;
    return;
  }
  for (const a of [...cur.attributes]) if (!next.hasAttribute(a.name)) cur.removeAttribute(a.name);
  for (const a of next.attributes) if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
  morphChildren(cur, next);
}
function morphChildren(cur, next) {
  const a = [...cur.childNodes];
  const b = [...next.childNodes];
  for (let i = 0; i < b.length; i++) {
    if (i < a.length) morph(a[i], b[i]);
    else cur.appendChild(b[i]);
  }
  for (let i = b.length; i < a.length; i++) a[i].remove();
}
function makeLive(el) {
  const native = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(el, "innerHTML", {
    get: () => native.get.call(el),
    set: (html) => {
      const t = document.createElement("template");
      t.innerHTML = html;
      morphChildren(el, t.content);
    },
  });
}
["#coach", "#lines", "#movelist", "#keyMoments", "#bestLabel", "#counts", "#accuracy", "#phases"].forEach((s) => {
  const el = document.querySelector(s);
  if (el) makeLive(el);
});
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---------------------------------------------------------------- storage
const hasChrome = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;
const store = {
  async get(k) {
    if (hasChrome) return (await chrome.storage.local.get(k))[k];
    try { return JSON.parse(localStorage.getItem(k)); } catch { return null; }
  },
  async set(k, v) {
    if (hasChrome) return chrome.storage.local.set({ [k]: v });
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ }
  },
  async remove(k) {
    if (hasChrome) return chrome.storage.local.remove(k);
    localStorage.removeItem(k);
  },
};
const CACHE_LIMIT = 40;
async function cacheGet(key) {
  const v = await store.get("fgr:" + key);
  return v && v.v === ANALYSIS_VERSION ? v : null;
}
async function cachePut(key, evals) {
  await store.set("fgr:" + key, { v: ANALYSIS_VERSION, evals });
  const idx = ((await store.get("fgr:index")) || []).filter((k) => k !== key);
  idx.push(key);
  while (idx.length > CACHE_LIMIT) await store.remove("fgr:" + idx.shift());
  await store.set("fgr:index", idx);
}

// ---------------------------------------------------------------- state
const S = {
  game: null,
  evals: [],
  results: [],
  opening: null,
  summary: null,
  cur: 0,            // mainline node: 0 = start, k = after ply k
  variation: null,   // { baseCur, moves: [{san,uci,from,to,fen,color}], idx }
  live: null,        // { fen, ev } live engine output for the variation
  liveToken: 0,
  flipped: false,
  me: null,          // the user's chess.com username, when known
  meLichess: null,   // the user's Lichess username, when known
  site: "chesscom",  // the game's site, for the board theme: "chesscom" | "lichess"
  orientHint: null,  // "w"/"b": which side to show at the bottom if the user isn't in the game
  left: "w",         // which player's column comes first (left) in the report: the user's
  peek: null,        // { k }: showing the engine's best move instead of the game's move k
  depth: 16,
  runId: 0,
  done: false,
  book: null,
  retry: null,       // { queue: [plyIndex], pos, status, msg, attemptFen, attemptMove, hint, answer, token }
};
const KEY_CLASSES = ["brilliant", "great", "miss", "mistake", "blunder"];
const LEARN_CLASSES = ["miss", "mistake", "blunder", "inaccuracy"];
let mainEngine = null;
let liveEngine = null;
const board = new Board($("#board"), { legalTargets, onMove: userMove });

// Several single-threaded engines analyse different positions of the game at once. Each
// position is searched exactly as before (same depth, same settings), just in parallel.
// One core is left for the live engine and the page.
const QUICK_DEPTH = 12; // depth of the first, fast pass (refined to full depth afterwards)
const POOL_SIZE = Math.max(
  1,
  Math.min((navigator.hardwareConcurrency || 2) - 1, navigator.deviceMemory && navigator.deviceMemory <= 4 ? 3 : 8)
);
async function getMainEngine() {
  if (!mainEngine) {
    mainEngine = (async () => {
      const made = await Promise.allSettled(Array.from({ length: POOL_SIZE }, () => createWorkerEngine(ENGINE_URL, { hash: 16 })));
      const ok = made.filter((r) => r.status === "fulfilled").map((r) => r.value);
      if (!ok.length) throw made[0].reason;
      return ok;
    })();
    mainEngine.catch(() => (mainEngine = null));
  }
  return mainEngine;
}
async function getLiveEngine() {
  if (!liveEngine) {
    liveEngine = createWorkerEngine(ENGINE_URL, { hash: 32 });
    liveEngine.catch(() => (liveEngine = null));
  }
  return liveEngine;
}
async function getBook() {
  if (!S.book) {
    const res = await fetch(new URL("../data/openings.json", import.meta.url));
    // Named openings, plus the positions strong players reach often (tools/book).
    const [openings, bookText] = await Promise.all([
      res.json(),
      fetch(new URL("../data/book.txt", import.meta.url)).then((r) => (r.ok ? r.text() : ""), () => ""),
    ]);
    S.book = makeBook(openings, bookText);
  }
  return S.book;
}

// ---------------------------------------------------------------- formatting
function fmtScore(e) {
  if (!e) return "…";
  if (e.terminal) return e.terminal;
  if (e.mate != null) return (e.mate < 0 ? "-" : "") + "M" + Math.abs(e.mate);
  if (e.cp == null) return "…";
  const v = e.cp / 100;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}
const whiteBetter = (e) => e && winProb(e) >= 0.5;

function sanLineHtml(fen, pv, max = 10) {
  const sans = uciLineToSan(fen, pv, max);
  return sans
    .map((m, i) => (m.color === "w" ? `${m.moveNumber}. ` : i === 0 ? `${m.moveNumber}… ` : "") + esc(m.san))
    .join(" ");
}

function uciToSan(fen, uci) {
  if (!uci) return null;
  const s = uciLineToSan(fen, [uci], 1)[0];
  return s ? s.san : uci;
}

// ---------------------------------------------------------------- node helpers
function mainFen(k) {
  return S.game.positions[k];
}
function currentFen() {
  const v = S.variation;
  if (v && v.idx > 0) return v.moves[v.idx - 1].fen;
  return mainFen(v ? v.baseCur : S.cur);
}
function kingInCheck(fen) {
  const c = new Chess(fen);
  if (!c.inCheck()) return null;
  for (const row of c.board()) for (const p of row) if (p && p.type === "k" && p.color === c.turn()) return p.square;
  return null;
}
function castleRook(move) {
  if (!/^O-O/.test(move.san)) return null;
  const r = move.color === "w" ? "1" : "8";
  return move.san.startsWith("O-O-O") ? { from: "a" + r, to: "d" + r } : { from: "h" + r, to: "f" + r };
}

// ---------------------------------------------------------------- rendering
function renderAll(animate = false) {
  renderBoard(animate);
  renderEval();
  renderCoach();
  renderLines();
  renderMoveCursor();
  renderGraph();
}

function renderBoard(animate) {
  if (!S.game) return;
  if (S.retry) {
    renderBestButton();
    return renderRetryBoard(animate);
  }
  const fen = currentFen();
  const st = { fen, interactive: true, arrows: [], check: kingInCheck(fen) };
  const v = S.variation;
  const peek = peekMove();
  if (peek) {
    // The engine's best move played instead of the game move, so the two can be compared.
    Object.assign(st, { fen: peek.fen, interactive: false, check: kingInCheck(peek.fen), lastMove: { from: peek.from, to: peek.to }, cls: "best", castleRook: castleRook(peek) });
  } else if (v && v.idx > 0) {
    const m = v.moves[v.idx - 1];
    st.lastMove = { from: m.from, to: m.to };
    st.castleRook = castleRook(m);
  } else {
    const k = v ? v.baseCur : S.cur;
    if (k > 0) {
      const ply = S.game.plies[k - 1];
      const r = S.results[k - 1];
      st.lastMove = { from: ply.from, to: ply.to };
      st.castleRook = castleRook(ply);
      if (r) {
        st.cls = r.cls;
        const shouldShowBest = !["best", "brilliant", "great", "book", "forced"].includes(r.cls);
        if (shouldShowBest && r.best && r.best !== ply.uci) {
          st.arrows.push({ from: r.best.slice(0, 2), to: r.best.slice(2, 4), kind: "best" });
        }
        // The coach's arrows: the tactic the move made (fork targets, pins…) or the reply it allows.
        const c = !v && coachFor(k);
        if (c) {
          const seen = new Set(st.arrows.map((a) => a.from + a.to));
          for (const a of c.arrows) if (!seen.has(a.from + a.to)) { seen.add(a.from + a.to); st.arrows.push(a); }
        }
      }
    }
  }
  if (animate === "back" && !peek && !(v && v.idx > 0)) {
    // Stepping back: the move just undone slides back to where it came from.
    const undone = S.game.plies[S.cur];
    const rook = undone && castleRook(undone);
    if (undone) st.slides = [[undone.to, undone.from], ...(rook ? [[rook.to, rook.from]] : [])];
  }
  st.animate = !!animate;
  st.slow = animate === "slow";
  playMoveSound(st);
  board.render(st);
  renderMaterial(st.fen);
  renderBestButton();
}

/** Best move for the turn that led to the current position (game ply k), or null. */
function bestForPly(k) {
  if (!S.game || k <= 0) return null;
  const before = S.evals[k - 1];
  const r = S.results[k - 1];
  const uci = (r && r.best) || (before && before.best);
  if (!uci) return null;
  const fenBefore = S.game.positions[k - 1];
  const c = new Chess(fenBefore);
  let mv;
  try {
    mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
  return { uci, san: mv.san, from: mv.from, to: mv.to, flags: mv.flags, color: mv.color, fen: c.fen(), line: before && before.lines && before.lines[0] };
}
function peekMove() {
  if (!S.peek || S.variation || S.retry || S.peek.k !== S.cur) return null;
  return bestForPly(S.cur);
}

/** The "Show best move" button: what should have been played on the move that led here. */
function renderBestButton() {
  const btn = $("#arrowBtn");
  if (!btn) return;
  const label = $("#bestLabel");
  const set = (html, { disabled = false, on = false } = {}) => {
    btn.disabled = disabled;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    label.innerHTML = html;
  };
  if (S.retry) return set(esc(t("bestHiddenRetry")), { disabled: true });
  if (S.variation) return set(esc(t("bestBackToCompare")), { disabled: true });
  const k = S.cur;
  if (k <= 0) return set(esc(t("showBest")), { disabled: true });
  const ply = S.game.plies[k - 1];
  const r = S.results[k - 1];
  const best = bestForPly(k);
  if (!best) return set(esc(t("bestAnalysing")), { disabled: true });
  if (r && r.cls === "book") return set(t("bestIsBook", `<b>${esc(ply.san)}</b>`), { disabled: true });
  if (best.uci === ply.uci) return set(t("bestWasBest", `<b>${esc(ply.san)}</b>`), { disabled: true });
  if (peekMove()) {
    return set(
      t("bestWasPlayed", `<b>${esc(best.san)}</b>`, `<span class="best-score">${esc(fmtScore(best.line))}</span>`, `<b>${esc(ply.san)}</b>`),
      { on: true }
    );
  }
  set(esc(t("showBest")));
}

/** Toggle between the game move and the engine's best move, animating the piece each way. */
function toggleBest() {
  if (S.retry || S.variation || S.cur <= 0) return;
  const k = S.cur;
  const best = bestForPly(k);
  if (!best || best.uci === S.game.plies[k - 1].uci) return;
  stopAutoplay();
  S.peek = S.peek && S.peek.k === k ? null : { k };
  // Start from the position before the move so the piece visibly travels.
  board.render({ fen: S.game.positions[k - 1], interactive: false, arrows: [] });
  requestAnimationFrame(() => renderBoard("slow"));
}

function currentEval() {
  const v = S.variation;
  if (v && v.idx > 0) {
    const fen = currentFen();
    return S.live && S.live.fen === fen ? S.live.ev : null;
  }
  return S.evals[v ? v.baseCur : S.cur] || null;
}

function renderEval() {
  const bar = $("#evalbar");
  const e = currentEval();
  const wp = e ? winProb(e) : 0.5;
  // Keep a sliver visible for the losing side, like a physical bar.
  const pct = Math.min(97, Math.max(3, wp * 100));
  bar.classList.toggle("flipped", S.flipped);
  bar.querySelector(".eb-fill").style.height = pct + "%";
  const t = bar.querySelector(".eb-text");
  t.textContent = e ? fmtScore(e).replace("+", "") : "";
  const whiteSide = wp >= 0.5;
  t.className = "eb-text " + (whiteSide !== S.flipped ? "bottom" : "top");
}

function renderPlayers() {
  if (!S.game) return;
  const h = S.game.headers || {};
  const acc = S.summary && S.summary.accuracy;
  const res = h.Result && h.Result !== "*" ? h.Result : "";
  const renderRow = (row, color) => {
    const name = color === "w" ? h.White || t("white") : h.Black || t("black");
    const elo = color === "w" ? h.WhiteElo : h.BlackElo;
    const a = acc ? acc[color] : null;
    const score = res ? (color === "w" ? res.split("-")[0] : res.split("-")[1]) : "";
    row.querySelector(".player-info").innerHTML = `<span class="swatch ${color}"></span><span class="player-name" title="${esc(name)}">${esc(name)}</span>
      ${elo ? `<span class="rating">(${esc(elo)})</span>` : ""}
      ${score ? `<span class="result">${esc(score.replace("1/2", "½"))}</span>` : ""}`;
    const accuracy = row.querySelector(".accchip");
    accuracy.hidden = a == null;
    accuracy.textContent = a == null ? "" : `${a.toFixed(1)}%`;
    accuracy.title = t("accuracy");
  };
  renderRow($("#pTop"), S.flipped ? "w" : "b");
  renderRow($("#pBottom"), S.flipped ? "b" : "w");
}

let materialPosition = null;
let materialFlipped = false;
function renderMaterial(fen) {
  const [placement] = fen.split(" ", 1);
  if (placement === materialPosition && S.flipped === materialFlipped) return;
  materialPosition = placement;
  materialFlipped = S.flipped;

  const { pieces, lead } = materialBalance(placement);
  for (const color of ["w", "b"]) {
    const top = S.flipped ? color === "w" : color === "b";
    const strip = $(top ? "#pTop .material" : "#pBottom .material");
    const opponent = color === "w" ? "b" : "w";
    const advantage = color === "w" ? lead : -lead;
    const positive = advantage > 0;
    strip.hidden = !pieces[color].length;
    strip.title = positive ? `${t("materialAdvantage")} +${advantage}` : t("materialImbalance");
    strip.setAttribute("aria-label", strip.title);
    strip.innerHTML = pieces[color].map(({ type, count }) =>
      `<span class="material-piece"><img class="${opponent}" src="${defaultPieceUrl(opponent, type)}" alt="" />
        ${count > 1 ? `<span>${count}</span>` : ""}</span>`
    ).join("") + (positive ? `<span class="material-lead">+${advantage}</span>` : "");
  }
}

// "<b>12. Nf3</b> is brilliant!" and so on, in the UI language (moveHtml: the move, as HTML).
const PHRASE = (cls, moveHtml) => t("phrase_" + cls, moveHtml);

function renderCoach() {
  const el = $("#coach");
  if (!S.game) return (el.innerHTML = "");
  if (S.retry) return renderRetryCoach(el);
  const v = S.variation;
  if (v && v.idx > 0) {
    const ev = currentEval();
    const moves = v.moves
      .map((m, i) => {
        const num = m.color === "w" ? `${m.moveNumber}. ` : i === 0 ? `${m.moveNumber}… ` : "";
        return `<span class="vm${i === v.idx - 1 ? " cur" : ""}" data-vi="${i + 1}">${num}${esc(m.san)}</span>`;
      })
      .join(" ");
    const last = v.moves[v.idx - 1];
    const prevFen = v.idx > 1 ? v.moves[v.idx - 2].fen : mainFen(v.baseCur);
    const said = describeCached(prevFen, last.uci);
    el.innerHTML = `
      <div class="head"><b>${esc(t("exploringLine"))}</b>
        <span class="score ${whiteBetter(ev) ? "white" : ""}">${fmtScore(ev)}</span></div>
      <div class="detail variation">${moves}</div>
      ${said ? `<div class="detail coach-note">${said}</div>` : ""}
      <div class="actions"><button class="btn" id="backToGame" type="button">${esc(t("backToGame"))}</button></div>`;
    el.querySelector("#backToGame").onclick = () => exitVariation();
    el.querySelectorAll(".vm").forEach((n) => (n.onclick = () => { v.idx = +n.dataset.vi; onNodeChange(false); }));
    return;
  }
  const k = S.cur;
  if (k === 0) {
    el.innerHTML = `<div class="head"><b>${esc(t("startingPosition"))}</b></div>
      <div class="detail">${S.opening ? t("openingIs", `<b>${esc(S.opening.name)}</b> (${esc(S.opening.eco)})`) : esc(t("startHint"))}</div>`;
    return;
  }
  const ply = S.game.plies[k - 1];
  const r = S.results[k - 1];
  const num = ply.color === "w" ? `${ply.moveNumber}.` : `${ply.moveNumber}…`;
  if (!r) {
    el.innerHTML = `<div class="head"><b>${num} ${esc(ply.san)}</b><span class="score">…</span></div><div class="detail muted">${esc(t("analyzing"))}</div>`;
    return;
  }
  const after = S.evals[k];
  const before = S.evals[k - 1];
  const notTop = !["best", "brilliant", "great", "book", "forced"].includes(r.cls);
  const c = coachFor(k);
  const parts = [];
  if (r.cls === "book") {
    const nm = S.book && S.book.name(ply.fenAfter);
    parts.push(nm ? `${esc(nm[1])} (${esc(nm[0])})` : esc(t("knownTheory")));
  }
  if (c) parts.push(...c.sentences);
  if (notTop && r.best && !(c && c.sentences.some((t) => /Best was|would have punished/.test(t)))) {
    const bestSan = uciToSan(ply.fenBefore, r.best);
    const bestLine = before && before.lines && before.lines[0];
    if (bestSan) {
      const move = `<b>${esc(bestSan)}</b>`;
      parts.push(bestLine ? t("bestWasScore", move, fmtScore(bestLine)) : t("bestWasMove", move));
    }
  }
  const actions = [];
  if (notTop && r.best) actions.push(`<button class="btn" type="button" data-act="best">${esc(t("showBestLine"))}</button>`);
  if (c && c.threat && ["inaccuracy", "mistake", "miss", "blunder"].includes(r.cls)) {
    actions.push(`<button class="btn" type="button" data-act="threat" title="${esc(t("threatTitle"))}">${esc(t("showThreat"))}</button>`);
  }
  el.innerHTML = `
    <div class="head">${iconSvg(r.cls)}<span>${PHRASE(r.cls, `<b>${num} ${esc(ply.san)}</b>`)}</span>
      <span class="score ${whiteBetter(after) ? "white" : ""}">${fmtScore(after)}</span></div>
    ${parts.length ? `<div class="detail coach-note">${parts.join(" ")}</div>` : ""}
    <div class="actions">${actions.join("")}</div>`;
  el.querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.act === "best" && before && before.lines[0]) playLine(k - 1, before.lines[0].pv);
      if (b.dataset.act === "threat" && c && c.threat) playLine(k, c.threat.pv);
    };
  });
}

// ---------------------------------------------------------------- coach (move explanations)
// The coach reads the position and the engine's lines (src/core/coach.js). Its comments only
// change when the evaluations do, so they're cached per move and per evaluation.
const coachCache = new Map();
function evalKey(e) {
  if (!e) return "-";
  return [e.depth, e.cp, e.mate, e.best, e.lines && e.lines.map((l) => l.pv && l.pv.slice(0, 8).join(" ")).join("|")].join("/");
}
function coachFor(k) {
  if (!S.game || k <= 0) return null;
  const ply = S.game.plies[k - 1];
  const r = S.results[k - 1];
  const before = S.evals[k - 1], after = S.evals[k];
  if (!r || !before || !after) return null;
  const key = `${S.runId}:${k}:${r.cls}:${r.best}:${evalKey(before)}:${evalKey(after)}`;
  let c = coachCache.get(k);
  if (c && c.key === key) return c.value;
  let value = null;
  try {
    value = coachComment(ply, r, before, after, {
      prevPly: S.game.plies[k - 2],
      prevOwnPly: S.game.plies[k - 3],
      history: S.game.positions.slice(0, k),
    });
  } catch (err) {
    console.warn("coach", err);
  }
  coachCache.set(k, { key, value });
  return value;
}
const describeCache = new Map();
function describeCached(fen, uci) {
  const key = fen + " " + uci;
  if (!describeCache.has(key)) {
    let d = null;
    try { d = describeMove(fen, uci); } catch (err) { console.warn("coach", err); }
    if (describeCache.size > 300) describeCache.clear();
    describeCache.set(key, d && d.text);
  }
  return describeCache.get(key);
}

function renderLines() {
  const el = $("#lines");
  if (!S.game) return (el.innerHTML = "");
  if (S.retry && S.retry.status !== "revealed" && S.retry.status !== "solved") {
    el.innerHTML = `<div class="hint">${esc(t("linesHidden"))}</div>`;
    return;
  }
  const fen = currentFen();
  const v = S.variation;
  let ev;
  if (v && v.idx > 0) ev = S.live && S.live.fen === fen ? S.live.ev : null;
  else ev = S.evals[S.cur];
  if (!ev) {
    el.innerHTML = `<div class="hint">${esc(t(v ? "engineThinking" : "waitingEngine"))}</div>`;
    return;
  }
  if (ev.terminal) {
    el.innerHTML = `<div class="hint">${t("gameOverResult", esc(ev.terminal))}</div>`;
    return;
  }
  const lineTip = esc(t("lineTitle"));
  el.innerHTML = ev.lines
    .map(
      (l, i) => `<div class="line" data-i="${i}" title="${lineTip}">
        <span class="score ${whiteBetter(l) ? "white" : ""}">${fmtScore(l)}</span>
        <span class="pv">${sanLineHtml(fen, l.pv, 9)}</span>
        <span class="depth">d${l.depth}</span></div>`
    )
    .join("");
  el.querySelectorAll(".line").forEach((n) => {
    n.onclick = () => {
      const line = ev.lines[+n.dataset.i];
      if (!v) playLine(S.cur, line.pv);
      else appendLine(line.pv.slice(0, 1));
    };
  });
}

function renderMoveList() {
  const el = $("#movelist");
  if (!S.game) return (el.innerHTML = "");
  let html = "";
  S.game.plies.forEach((p, i) => {
    if (p.color === "w") html += `<div class="num">${p.moveNumber}.</div>`;
    else if (i === 0) html += `<div class="num">${p.moveNumber}.</div><div></div>`;
    const r = S.results[i];
    const icon = r ? iconSvg(r.cls) : `<span class="noicon"></span>`;
    const color = r ? `style="--move-color:${COLORS[r.cls]}"` : "";
    html += `<button type="button" class="mv ${r ? "c-" + r.cls : ""}" ${color} data-k="${i + 1}" title="${r ? esc(clsLabel(r.cls)) : ""}">${icon}${esc(p.san)}</button>`;
  });
  el.innerHTML = html;
  el.querySelectorAll(".mv").forEach((b) => (b.onclick = () => goto(+b.dataset.k, false)));
  renderMoveCursor();
}

function renderMoveCursor() {
  const el = $("#movelist");
  const k = S.variation ? S.variation.baseCur : S.cur;
  el.querySelectorAll(".mv.cur").forEach((b) => b.classList.remove("cur"));
  const b = el.querySelector(`.mv[data-k="${k}"]`);
  if (b) {
    b.classList.add("cur");
    const box = el;
    if (!el.closest(".tab").hidden) {
      const br = b.getBoundingClientRect();
      const cr = box.getBoundingClientRect();
      if (br.top < cr.top || br.bottom > cr.bottom) box.scrollTop += br.top - cr.top - cr.height / 2;
    }
  }
}

function renderGraph() {
  const el = $("#graph");
  if (!S.game) return (el.innerHTML = "");
  const W = 400, H = 92;
  const N = Math.max(1, S.game.positions.length - 1);
  const pts = S.evals.map((e, i) => (e ? [(i / N) * W, (1 - Math.min(0.98, Math.max(0.02, winProb(e)))) * H] : null)).filter(Boolean);
  const notable = new Set(["brilliant", "great", "miss", "mistake", "blunder"]);
  let marks = "";
  S.results.forEach((r, i) => {
    if (!notable.has(r.cls) || !S.evals[i + 1]) return;
    const x = ((i + 1) / N) * W;
    const y = (1 - Math.min(0.98, Math.max(0.02, winProb(S.evals[i + 1])))) * H;
    marks += `<circle cx="${x}" cy="${y}" r="3.4" fill="${COLORS[r.cls]}" stroke="#111" stroke-width="1"/>`;
  });
  const area = pts.length ? `M0,${H} L${pts.map((p) => p.join(",")).join(" L")} L${pts[pts.length - 1][0]},${H} Z` : "";
  const cx = ((S.variation ? S.variation.baseCur : S.cur) / N) * W;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#333a46"/>
    <path d="${area}" fill="#e8e9ec"/>
    <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#8a8f98" stroke-width="0.6" stroke-dasharray="3 3"/>
    <line x1="${cx}" y1="0" x2="${cx}" y2="${H}" stroke="#49b98c" stroke-width="1.4"/>
    ${marks}
  </svg>`;
  el.querySelector("svg").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    goto(Math.round(((e.clientX - r.left) / r.width) * N), false);
  };
}

const GAME_RATING_TIP = t("gameRatingTip");
function renderReport() {
  if (!S.game) return;
  const h = S.game.headers || {};
  const acc = S.summary && S.summary.accuracy;
  const rating = S.summary && S.summary.rating;
  const card = (c) => `<div class="card"><div class="name">${esc(c === "w" ? h.White || t("white") : h.Black || t("black"))}</div>
    <div class="num">${acc && acc[c] != null ? acc[c].toFixed(1) : "–"}</div><div class="lbl">${esc(t("accuracy"))}</div>
    <div class="elo${S.refining ? " provisional" : ""}" title="${esc(GAME_RATING_TIP + (S.refining ? t("refiningTip") : ""))}">
      ${esc(t("gameRating"))} <b>${rating && rating[c] ? rating[c] : "–"}</b></div></div>`;
  const [L, R] = S.left === "b" ? ["b", "w"] : ["w", "b"];
  $("#accuracy").innerHTML = card(L) + card(R);
  renderPhases();
  renderKeyMoments();
  const counts = (S.summary && S.summary.counts) || { w: {}, b: {} };
  $("#counts").innerHTML = CLASSES.filter((c) => c !== "forced")
    .map((c) => {
      const l = counts[L][c] || 0;
      const r = counts[R][c] || 0;
      return `<tr class="${l + r === 0 ? "zero" : ""}"><td class="n" style="color:${l ? COLORS[c] : ""}">${l}</td>
        <td class="mid">${iconSvg(c)}<span>${esc(clsLabel(c))}</span></td>
        <td class="n" style="color:${r ? COLORS[c] : ""}">${r}</td></tr>`;
    })
    .join("");
  $("#openingName").innerHTML = S.opening ? `<b>${esc(S.opening.name)}</b> · ${esc(S.opening.eco)}` : "";
}

function renderProgress(done, total, note) {
  const p = $("#progress");
  if (done >= total) {
    p.hidden = true;
    return;
  }
  p.hidden = false;
  p.querySelector(".bar i").style.width = `${(done / total) * 100}%`;
  p.querySelector(".ptext").textContent = note || t("progressFull", done, total, S.depth);
}

function renderGameHeader(game) {
  const h = game.headers || {};
  const termination = String(h.Termination ?? "").trim();
  const outcome = /^(normal|unterminated|[-?]+)$/i.test(termination) ? "" : termination;
  $("#gameTitle").textContent = outcome || t("vsPlayers", h.White || t("white"), h.Black || t("black"));

  const score = !outcome && /^(1-0|0-1|1\/2-1\/2)$/.test(h.Result) ? h.Result.replaceAll("1/2", "½").replace("-", "–") : "";
  const details = [
    ["#gameDate", formatGameDate(h.Date || h.UTCDate)],
    ["#gameClock", formatTimeControl(h.TimeControl)],
    ["#gameScore", score],
  ];
  for (const [selector, value] of details) {
    const field = $(selector);
    field.textContent = value;
    field.hidden = !value;
  }

  const source = $("#gameSource");
  const showSource = !EMBEDDED && /^https?:\/\//i.test(game.source || "");
  source.hidden = !showSource;
  if (showSource) {
    source.href = game.source;
    source.textContent = t("viewOn", parseLichessUrl(game.source) ? "Lichess" : "chess.com");
  } else {
    source.removeAttribute("href");
  }
  $("#gameDetails").hidden = !showSource && details.every(([, value]) => !value);
  $("#gameHeader").hidden = false;
}

function formatGameDate(value) {
  // PGN dates may only specify a year or a month. Use UTC so the date doesn't shift by time zone.
  const parts = /^(\d{4})(?:[.-](\d{2}|\?\?)(?:[.-](\d{2}|\?\?))?)?$/.exec(value || "");
  if (!parts) return "";
  const [, year, rawMonth, rawDay] = parts;
  const month = rawMonth === "??" ? "" : rawMonth;
  const day = month && rawDay !== "??" ? rawDay : "";
  const iso = `${year}-${month || "01"}-${day || "01"}`;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return "";
  const options = { year: "numeric", timeZone: "UTC" };
  if (month) options.month = "short";
  if (day) options.day = "numeric";
  return new Intl.DateTimeFormat(document.documentElement.lang, options).format(date);
}

function formatTimeControl(value) {
  const tc = String(value ?? "").trim();
  if (!tc || /^[-?]+$/.test(tc)) return "";
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc);
  if (!m) return /^1\/\d+$/.test(tc) ? t("daily") : tc;
  const base = +m[1];
  const increment = +(m[2] || 0);
  const unit = (number, name) =>
    new Intl.NumberFormat(document.documentElement.lang, { style: "unit", unit: name }).format(number);
  const minutes = Math.floor(base / 60);
  const seconds = base % 60;
  const duration = [];
  if (minutes) duration.push(unit(minutes, "minute"));
  if (seconds || !minutes) duration.push(unit(seconds, "second"));
  return duration.join(" ") + (increment ? ` + ${unit(increment, "second")}` : "");
}

// ---------------------------------------------------------------- navigation
function goto(k, animate) {
  if (!S.game) return;
  const max = S.game.positions.length - 1;
  k = Math.max(0, Math.min(max, k));
  const wasVar = !!S.variation;
  stopAutoplay();
  S.peek = null;
  S.variation = null;
  S.retry = null;
  S.live = null;
  S.liveToken++;
  // Slide one step forward or back; jumps (and fast repeated steps) just snap.
  const anim = animate && !wasVar && Math.abs(k - S.cur) === 1 ? (k > S.cur ? true : "back") : false;
  S.cur = k;
  renderAll(anim);
}

// Holding an arrow key (or clicking fast) steps several times a second: animating every step
// then only adds lag, so steps closer together than this just snap into place.
const FAST_STEP_MS = 140;
let lastStepAt = 0;

function step(dir) {
  const now = performance.now();
  const animate = now - lastStepAt > FAST_STEP_MS;
  lastStepAt = now;
  stopAutoplay();
  if (S.peek) S.peek = null;
  if (S.retry) return goto(S.retry.queue[S.retry.pos] + (dir > 0 ? 1 : 0), false);
  const v = S.variation;
  if (v) {
    if (dir > 0 && v.idx < v.moves.length) { v.idx++; return onNodeChange(animate); }
    if (dir < 0) {
      v.idx--;
      if (v.idx <= 0) return exitVariation();
      return onNodeChange(false);
    }
    return;
  }
  goto(S.cur + dir, animate);
}

function exitVariation() {
  const base = S.variation ? S.variation.baseCur : S.cur;
  S.variation = null;
  goto(base, false);
}

function onNodeChange(animate) {
  renderAll(animate);
  if (S.variation && S.variation.idx > 0) runLive();
}

/** The position the player is moving in: the retry position or the one on the board. */
const moveFen = () => (S.retry ? S.game.positions[S.retry.queue[S.retry.pos]] : currentFen());

/**
 * Legal destination squares for the piece on `square`. For castling, both the king's
 * destination and the rook's square are accepted (chess.com lets you drop the king on the rook).
 */
function legalTargets(square) {
  if (!S.game) return [];
  if (S.retry && S.retry.status !== "trying") return [];
  try {
    const out = new Set();
    for (const m of new Chess(moveFen()).moves({ square, verbose: true })) {
      out.add(m.to);
      if (m.flags.includes("k")) out.add("h" + m.from[1]);
      if (m.flags.includes("q")) out.add("a" + m.from[1]);
    }
    return [...out];
  } catch {
    return [];
  }
}

/** King dropped on its own rook means castle that way. */
function normalizeCastle(fen, from, to) {
  const c = new Chess(fen);
  const piece = c.get(from);
  const target = c.get(to);
  if (piece && piece.type === "k" && target && target.type === "r" && target.color === piece.color) {
    return to[0] === "h" ? "g" + from[1] : "c" + from[1];
  }
  return to;
}

function userMove({ from, to }) {
  stopAutoplay();
  S.peek = null;
  to = normalizeCastle(moveFen(), from, to);
  if (S.retry) return retryMove(from, to);
  const fen = currentFen();
  const c = new Chess(fen);
  let mv;
  try {
    mv = c.move({ from, to, promotion: "q" });
  } catch {
    return renderBoard(false);
  }
  const uci = mv.from + mv.to + (mv.promotion || "");
  // Playing the actual game move just steps forward in the main line.
  if (!S.variation) {
    const next = S.game.plies[S.cur];
    if (next && next.uci === uci) return goto(S.cur + 1, false);
    S.variation = { baseCur: S.cur, moves: [], idx: 0 };
  } else {
    const v = S.variation;
    const nextVar = v.moves[v.idx];
    if (nextVar && nextVar.uci === uci) { v.idx++; return onNodeChange(false); }
  }
  pushVarMove(mv, c.fen());
  onNodeChange(false);
}

function pushVarMove(mv, fen) {
  const v = S.variation;
  v.moves = v.moves.slice(0, v.idx);
  v.moves.push({
    san: mv.san, uci: mv.from + mv.to + (mv.promotion || ""), from: mv.from, to: mv.to,
    fen, color: mv.color, moveNumber: +mv.before.split(" ")[5],
  });
  v.idx++;
}

/** Show a line (UCI list) from mainline node k as a variation, positioned on its first move. */
function playLine(k, pv) {
  S.retry = null;
  S.variation = { baseCur: k, moves: [], idx: 0 };
  S.cur = k;
  appendLine(pv, true);
  S.variation.idx = Math.min(1, S.variation.moves.length);
  if (!S.variation.idx) S.variation = null;
  S.peek = null;
  switchTab("moves");
  onNodeChange(true);
  if (S.variation) autoplay(S.variation);
}

// Plays a variation forward one move at a time, slowly enough to follow.
// Any navigation (arrows, clicks, moving a piece) stops it.
const AUTOPLAY_MS = 1100;
let autoTimer = null;
function stopAutoplay() {
  clearTimeout(autoTimer);
  autoTimer = null;
}
function autoplay(v) {
  stopAutoplay();
  const tick = () => {
    if (S.variation !== v || v.idx >= v.moves.length) return stopAutoplay();
    v.idx++;
    onNodeChange("slow");
    autoTimer = v.idx < v.moves.length ? setTimeout(tick, AUTOPLAY_MS) : null;
  };
  autoTimer = setTimeout(tick, AUTOPLAY_MS);
}

function appendLine(pv, silent) {
  const v = S.variation;
  const c = new Chess(currentFen());
  v.moves = v.moves.slice(0, v.idx);
  for (const u of pv) {
    let mv;
    try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    v.moves.push({ san: mv.san, uci: u, from: mv.from, to: mv.to, fen: c.fen(), color: mv.color, moveNumber: +mv.before.split(" ")[5] });
  }
  if (!silent) { v.idx++; onNodeChange(true); }
}

async function runLive() {
  const fen = currentFen();
  const token = ++S.liveToken;
  const term = terminalEval(fen);
  if (term) {
    S.live = { fen, ev: term };
    renderEval(); renderLines(); renderCoach();
    return;
  }
  const eng = await getLiveEngine();
  if (token !== S.liveToken) return;
  eng.stop();
  eng.analyze(fen, {
    depth: 24,
    multiPV: 3,
    shouldRun: () => token === S.liveToken,
    onUpdate: (lines) => {
      if (token !== S.liveToken || lines[0].depth < 6) return;
      S.live = { fen, ev: evalFromEngine({ lines, bestmove: null }) };
      renderEval(); renderLines(); renderCoach(); renderBoard(false);
    },
  });
}

function switchTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $("#tab-report").hidden = name !== "report";
  $("#tab-moves").hidden = name !== "moves";
  if (name === "moves") renderMoveCursor();
}

// ---------------------------------------------------------------- analysis
function reclassify() {
  const { results, opening } = classifyGame(S.game, S.evals, S.book);
  S.results = results;
  S.opening = opening;
  S.summary = summarize(S.game, S.evals, results);
}

async function startReview(game) {
  const runId = ++S.runId;
  // Cut short any review still running in the pool.
  if (mainEngine) mainEngine.then((pool) => pool.forEach((e) => e.stop())).catch(() => {});
  if (S.game !== game) {
    $("#rateBar").hidden = true;
    // Over chess.com/Lichess this frame now shows another game than the page's: Free Review must
    // open a fresh frame next time instead of revealing this one.
    if (EMBEDDED && booted) notifyParent("fgr-game-changed");
  }
  S.game = game;
  orientForUser(game);
  S.evals = [];
  S.results = [];
  S.summary = null;
  S.refining = false;
  S.opening = null;
  S.cur = 0;
  S.variation = null;
  S.peek = null;
  S.retry = null;
  S.live = null;
  S.done = false;
  showView("review");
  switchTab("report");
  renderGameHeader(game);
  renderPlayers();
  renderMoveList();
  renderReport();
  renderAll(false);
  if (game.warning) console.warn(game.warning);
  if (!game.plies.length) {
    renderProgress(0, 1, t("noMoves"));
    return;
  }

  await getBook();
  const cacheKey = game.key ? `${game.key}:d${S.depth}` : null;
  const cached = cacheKey && (await cacheGet(cacheKey));
  if (runId !== S.runId) return;
  if (cached && cached.evals.length === game.positions.length) {
    S.evals = cached.evals;
    finishAnalysis();
    return;
  }

  const total = game.positions.length;
  renderProgress(0, total, t("startingEngine"));
  let engines;
  try {
    engines = await getMainEngine();
  } catch (e) {
    renderProgress(0, 1, t("engineFailed", e.message));
    return;
  }
  if (runId !== S.runId) return;
  const isCancelled = () => runId !== S.runId;
  let lastPaint = 0;
  const paint = (force) => {
    const now = performance.now();
    if (!force && now - lastPaint < 250) return;
    lastPaint = now;
    reclassify();
    renderMoveList();
    renderReport();
    renderGraph();
    renderPlayers();
    if (!S.variation && !S.retry) { renderEval(); renderCoach(); renderLines(); renderBoard(false); }
  };

  // Pass 1: a quick, shallow look at the whole game, so the review is usable in seconds.
  const quick = S.depth > QUICK_DEPTH;
  if (quick) {
    const first = await evaluateGame(game, engines, {
      depth: QUICK_DEPTH,
      movetime: 1500,
      isCancelled,
      onProgress: (_i, ev, done) => {
        if (isCancelled()) return;
        S.evals = ev;
        renderProgress(done, total + 1, t("progressQuick", done, total));
        paint(done === total);
      },
    });
    if (!first || isCancelled()) return;
    S.evals = first.slice();
    S.done = true;
    reclassify();
    renderAll(false);
    renderMoveList();
    renderReport();
    renderPlayers();
    noteReviewDone(game);
  }

  // Pass 2: the full-depth review. While it runs, deep results replace the quick ones in
  // order, so neighbouring moves are always judged at the same depth (except at the seam).
  let prefix = 0;
  const progressKey = quick ? "progressRefine" : "progressFull";
  S.refining = quick;
  const evals = await evaluateGame(game, engines, {
    depth: S.depth,
    isCancelled,
    onProgress: (_i, ev, done) => {
      if (isCancelled()) return;
      if (quick) {
        while (prefix < total && ev[prefix]) S.evals[prefix] = ev[prefix++];
      } else {
        S.evals = ev;
      }
      renderProgress(done, total + (done === total ? 0 : 1), t(progressKey, done, total, S.depth));
      paint(done === total);
    },
  });
  if (!evals || isCancelled()) return;
  S.evals = evals;
  if (cacheKey) cachePut(cacheKey, evals);
  finishAnalysis();
}

function finishAnalysis() {
  S.done = true;
  S.refining = false;
  reclassify();
  renderProgress(1, 1);
  renderMoveList();
  renderReport();
  renderPlayers();
  renderAll(false);
  noteReviewDone(S.game);
}

// ---------------------------------------------------------------- loading games
// The loader is a full page while no review is open, and a small menu under "Load game" once one is.
function showView(name) {
  const loader = $("#loaderView");
  const openingLoader = name === "loader";
  const asMenu = openingLoader && !!S.game;
  const focusInLoader = loader.contains(document.activeElement);
  const home = asMenu ? $("#loadPop") : $(".panel");
  if (loader.parentElement !== home) home.prepend(loader);
  if (asMenu) {
    $("#settingsPop").hidden = true;
    $("#settingsBtn").setAttribute("aria-expanded", "false");
  }
  loader.hidden = !openingLoader;
  $("#loadPop").hidden = !asMenu;
  $("#loadBtn").setAttribute("aria-expanded", String(asMenu));
  $("#reviewView").hidden = openingLoader && !asMenu;
  if (openingLoader) $("#rateBar").hidden = true;
  document.body.classList.toggle("loader-open", openingLoader && !asMenu);
  if (!openingLoader && focusInLoader) $("#startReview").focus({ preventScroll: true });
}
const loadMenuOpen = () => !$("#loadPop").hidden;

function showLoader(err, { pending = false } = {}) {
  showView("loader");
  $("#loaderControls").hidden = pending;
  $("#loaderIntro").hidden = pending;
  $("#sampleGame").hidden = pending;
  // A review is already open: offer the way back to it.
  $("#loaderBack").hidden = !S.game;
  if (S.game) {
    const h = S.game.headers || {};
    $("#loaderBackGame").textContent = h.White && h.Black ? t("vsPlayers", h.White, h.Black) : "";
  }
  $("#loaderError").textContent = err || "";
}

function setLoaderMethod(playerSearch) {
  $("#loadByPlayer").checked = playerSearch;
  $("#loadByLink").checked = !playerSearch;
  $("#pasteForm").hidden = playerSearch;
  $("#searchForm").hidden = !playerSearch;
}

/**
 * Which site's look the review uses ("chesscom" or "lichess"): the site the game came from.
 * Re-applies the board theme when it changes.
 */
function setSite(site) {
  if ((S.site || "chesscom") === site) return;
  S.site = site;
  applyTheme();
}

let loadRun = 0;
/** Loads links from Free Review and Load game through the same finished-game checks. */
async function loadText(text, { url, players = [], flipped = false, confirmedFinished = false } = {}) {
  text = text.trim();
  if (!text) return;
  const run = ++loadRun;
  const status = $("#loaderStatus");
  $("#loaderError").textContent = "";
  status.textContent = t("loadingGame");
  try {
    let game;
    let site = S.site;
    let orientHint = flipped ? "b" : null;
    if (/^(https?:\/\/)?([\w-]+\.)?lichess\.org\//i.test(text)) {
      const ref = parseLichessUrl(/^https?:/i.test(text) ? text : "https://" + text);
      if (!ref) throw new Error(t("errNotLichess"));
      game = await fetchLichessGame(ref);
      site = "lichess";
      if (ref.color === "black") orientHint = "b";
    } else if (url || /^https?:\/\//i.test(text) || /^([\w-]+\.)?chess\.com\//i.test(text)) {
      const ref = parseGameUrl(/^https?:/i.test(text) ? text : "https://" + text);
      if (!ref) throw new Error(t(url ? "errNoGame" : "errNotLink"));
      game = await fetchGame(ref, { players: [S.me, ...players], confirmedFinished });
      site = "chesscom";
    } else {
      game = gameFromPgn(text);
    }
    if (run !== loadRun) return;
    if (!game.plies.length) throw new Error(t("errNoMoves"));
    status.textContent = "";
    setSite(site);
    S.orientHint = orientHint;
    S.searched = null;
    await startReview(game);
  } catch (e) {
    if (run !== loadRun) return;
    status.textContent = "";
    if (url) {
      setLoaderMethod(false);
      if (!$("#pasteBox").value) $("#pasteBox").value = url;
    }
    showLoader(e.message || String(e));
    return false;
  }
}

/** The bundled sample game (Morphy's Opera Game, 1858), for "Try a famous game" and #sample. */
async function samplePgn() {
  const res = await fetch("../data/sample-opera-game.pgn");
  if (!res.ok) throw new Error(t("errSample"));
  return res.text();
}
async function loadSample() {
  const run = ++loadRun;
  $("#loaderStatus").textContent = t("loadingGame");
  $("#loaderError").textContent = "";
  try {
    const pgn = await samplePgn();
    if (run === loadRun) await loadText(pgn);
  } catch (e) {
    if (run !== loadRun) return;
    $("#loaderStatus").textContent = "";
    showLoader(e.message || String(e));
  }
}

let searchRun = 0;
async function findUserGames() {
  const name = $("#userBox").value.trim();
  if (!name) return;
  const run = ++searchRun;
  const list = $("#recentList");
  const status = $("#searchStatus");
  const site = $("#userSite").value;
  store.set("fgr:userSite", site);
  list.replaceChildren();
  status.classList.remove("error");
  status.textContent = t("loading");
  try {
    const games = site === "lichess" ? await recentLichessGames(name) : await recentGames(name);
    if (run !== searchRun) return;
    if (!games.length) {
      status.textContent = t("noRecent");
      return;
    }
    const dateFormat = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium" });
    status.textContent = t("recentGamesFor", name);
    list.innerHTML = games
      .map((g, i) => {
        const res = g.white.result === "win" ? "1–0" : g.black.result === "win" ? "0–1" : "½–½";
        const date = g.endTime ? dateFormat.format(g.endTime * 1000) : "";
        const details = [g.timeClass, date].filter(Boolean).join(" · ");
        return `<li><button type="button" data-i="${i}">
          <span class="who">
            <span class="match">${esc(g.white.username)} <span class="meta">(${esc(g.white.rating)})</span>
            ${esc(t("vs"))} ${esc(g.black.username)} <span class="meta">(${esc(g.black.rating)})</span></span>
            <span class="meta">${esc(details)}</span>
          </span><span class="res">${res}</span></button></li>`;
      })
      .join("");
    list.querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        const item = games[+b.dataset.i];
        let g;
        try {
          g = item.site === "lichess" ? gameFromLichessJson(item.json) : gameFromArchive(item);
        } catch (e) {
          return showLoader(e.message || String(e));
        }
        ++loadRun;
        $("#loaderStatus").textContent = "";
        setSite(item.site === "lichess" ? "lichess" : "chesscom");
        // The searched player goes at the bottom.
        S.orientHint = item.black.username.toLowerCase() === name.toLowerCase() ? "b" : "w";
        S.searched = name;
        startReview(g);
      };
    });
  } catch (e) {
    if (run !== searchRun) return;
    status.classList.add("error");
    status.textContent = e.message || String(e);
  }
}

// ---------------------------------------------------------------- key moments
function keyPlies() {
  return S.results.map((r, i) => (KEY_CLASSES.includes(r.cls) ? i : -1)).filter((i) => i >= 0);
}
function jumpKey(dir) {
  if (!S.game) return;
  const here = S.retry ? S.retry.queue[S.retry.pos] + 1 : S.variation ? S.variation.baseCur : S.cur;
  const ks = keyPlies().map((i) => i + 1);
  const target = dir > 0 ? ks.find((k) => k > here) : [...ks].reverse().find((k) => k < here);
  if (target != null) {
    switchTab("moves");
    goto(target, false);
  }
}

function renderKeyMoments() {
  const el = $("#keyMoments");
  const ks = keyPlies();
  if (!S.results.length || !ks.length) {
    el.innerHTML = "";
    return;
  }
  const bottom = S.flipped ? "b" : "w";
  const learn = learnQueue(bottom);
  const name = bottom === "w" ? (S.game.headers.White || t("white")) : (S.game.headers.Black || t("black"));
  el.innerHTML = `<h3>${esc(t("keyMoments"))}</h3>
    ${learn.length ? `<button class="btn wide learn" type="button" id="learnBtn">${t("learnFrom", esc(name), learn.length)}</button>` : ""}
    <div class="km-list">${ks
      .map((i) => {
        const p = S.game.plies[i];
        const r = S.results[i];
        const num = p.color === "w" ? `${p.moveNumber}.` : `${p.moveNumber}…`;
        return `<button type="button" class="km" data-k="${i + 1}">${iconSvg(r.cls)}<span><b>${num} ${esc(p.san)}</b> ${esc(clsLabel(r.cls))}</span>
          <span class="km-eval">${fmtScore(S.evals[i + 1])}</span></button>`;
      })
      .join("")}</div>`;
  el.querySelectorAll(".km").forEach((b) => (b.onclick = () => { switchTab("moves"); goto(+b.dataset.k, false); }));
  const lb = el.querySelector("#learnBtn");
  if (lb) lb.onclick = () => startRetry(learn);
}

function learnQueue(color) {
  return S.results
    .map((r, i) => (["miss", "mistake", "blunder"].includes(r.cls) && S.game.plies[i].color === color && r.best ? i : -1))
    .filter((i) => i >= 0);
}

// ---------------------------------------------------------------- phase ratings
// Each phase is scored exactly like the game's accuracy, on that phase's moves only.
function renderPhases() {
  const el = $("#phases");
  if (!S.summary || !S.summary.accuracy || !S.summary.accuracy.perMove) {
    el.innerHTML = "";
    return;
  }
  const acc = { opening: { w: [], b: [] }, middlegame: { w: [], b: [] }, endgame: { w: [], b: [] } };
  let endgame = false;
  S.results.forEach((r, i) => {
    const p = S.game.plies[i];
    let mat = 0;
    for (const ch of p.fenBefore.split(" ")[0]) mat += { q: 9, r: 5, b: 3, n: 3 }[ch.toLowerCase()] || 0;
    if (mat <= 26) endgame = true;
    const phase = endgame ? "endgame" : r.cls === "book" || p.moveNumber <= 10 ? "opening" : "middlegame";
    const m = S.summary.accuracy.perMove[i];
    if (m) acc[phase][p.color].push(m);
  });
  const icon = (a) => (a >= 95 ? "best" : a >= 85 ? "excellent" : a >= 75 ? "good" : a >= 60 ? "inaccuracy" : a >= 45 ? "mistake" : "blunder");
  const cell = (xs) => {
    if (!xs.length) return `<td class="n">–</td>`;
    const a = blendAccuracy(xs);
    return `<td class="n" title="${esc(t("phaseTitle", a.toFixed(1), xs.length))}">${iconSvg(icon(a))}</td>`;
  };
  el.innerHTML = `<table class="counts phases">${["opening", "middlegame", "endgame"]
    .map((ph) => {
      const [L, R] = S.left === "b" ? ["b", "w"] : ["w", "b"];
      return `<tr>${cell(acc[ph][L])}<td class="mid">${esc(t("phase_" + ph))}</td>${cell(acc[ph][R])}</tr>`;
    })
    .join("")}</table>`;
}

// ---------------------------------------------------------------- retry / learn mode
function startRetry(queue) {
  if (!queue.length) return;
  S.variation = null;
  S.live = null;
  S.liveToken++;
  S.retry = { queue, pos: 0 };
  resetRetry();
  switchTab("moves");
  renderAll(false);
}
function resetRetry() {
  const r = S.retry;
  Object.assign(r, { status: "trying", msg: null, attemptFen: null, attemptMove: null, attemptSan: null, hint: false, cls: null });
  S.cur = r.queue[r.pos];
}
function nextRetry() {
  const r = S.retry;
  if (r.pos + 1 >= r.queue.length) return goto(r.queue[r.pos] + 1, false);
  r.pos++;
  resetRetry();
  renderAll(false);
}

// ---------------------------------------------------------------- move sounds
// Played whenever the position on the board changes: stepping through the game, playing lines,
// the best-move comparison and moves you make (sounds.js). Off in Settings → "Move sounds".
let soundsOn = true;
let lastSoundAt = 0;
function sound(kind) {
  if (!soundsOn) return;
  // Holding an arrow key would otherwise stack dozens of sounds.
  const now = performance.now();
  if (now - lastSoundAt < 45) return;
  lastSoundAt = now;
  playSound(kind);
}
/** Picks the sound for the move that takes the board from what it shows now to st. */
function playMoveSound(st) {
  const prev = board.fen;
  if (!prev || prev === st.fen || !st.lastMove) return;
  const count = (fen) => fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").length;
  const pieceAt = (fen, sq) => {
    try {
      return new Chess(fen).get(sq) || null;
    } catch {
      return null;
    }
  };
  const moved = pieceAt(st.fen, st.lastMove.to);
  const before = pieceAt(prev, st.lastMove.from);
  if (st.check) {
    let mate = false;
    try {
      mate = new Chess(st.fen).isCheckmate();
    } catch {}
    return sound(mate ? "end" : "check");
  }
  if (st.castleRook) return sound("castle");
  if (before && moved && before.type === "p" && moved.type !== "p") return sound("promote");
  if (count(st.fen) < count(prev)) return sound("capture");
  sound("move");
}

function renderRetryBoard(animate) {
  const r = S.retry;
  const i = r.queue[r.pos];
  const fen = r.attemptFen || S.game.positions[i];
  const st = { fen, interactive: r.status === "trying", arrows: [], check: kingInCheck(fen), animate };
  if (r.attemptMove) {
    st.lastMove = r.attemptMove;
    st.cls = r.cls;
  } else if (i > 0) {
    const prev = S.game.plies[i - 1];
    st.lastMove = { from: prev.from, to: prev.to };
  }
  playMoveSound(st);
  board.render(st);
  renderMaterial(st.fen);
}

// The retry texts that name a class ("In the game, … was a mistake."), per class for grammar.
const RETRY_WAS = new Set(["inaccuracy", "mistake", "miss", "blunder"]);
function renderRetryCoach(el) {
  const r = S.retry;
  const i = r.queue[r.pos];
  const ply = S.game.plies[i];
  const res = S.results[i];
  const side = t(ply.color === "w" ? "white" : "black");
  const num = ply.color === "w" ? `${ply.moveNumber}.` : `${ply.moveNumber}…`;
  const counter = r.queue.length > 1 ? `<span class="score">${r.pos + 1} / ${r.queue.length}</span>` : "";
  const more = r.pos + 1 < r.queue.length;
  let head, detail = "", actions = "";
  if (r.status === "solved" || r.status === "revealed") {
    const attempt = `<b>${esc(r.attemptSan)}</b>`;
    head = `${iconSvg(r.cls)}<span>${r.status === "solved" ? PHRASE(r.cls, attempt) : t("bestWasBest", attempt)}</span>${counter}`;
    detail = r.status === "solved" ? esc(t(r.cls === "best" ? "retryExact" : "retryKeeps")) : "";
    actions = `<button class="btn primary" type="button" data-act="next">${esc(t(more ? "nextMistake" : "done"))}</button>
      <button class="btn" type="button" data-act="line">${esc(t("seeLine"))}</button>`;
  } else {
    head = `${iconSvg(res.cls)}<span>${t("findBetter", `<b>${esc(side)}</b>`)}</span>${counter}`;
    const played = `<b>${num} ${esc(ply.san)}</b>`;
    detail = RETRY_WAS.has(res.cls) ? t("retryWas_" + res.cls, played) : t("retryWasOther", played, esc(clsLabel(res.cls)));
    if (r.status === "checking") detail += `<div class="retry-msg">${t("checking", esc(r.attemptSan))}</div>`;
    else if (r.msg) detail += `<div class="retry-msg bad">${esc(r.msg)}</div>`;
    if (r.hint && res.best) {
      const piece = new Chess(S.game.positions[i]).get(res.best.slice(0, 2));
      if (piece) detail += `<div class="retry-msg">${esc(t("hint_" + piece.type, res.best.slice(0, 2)))}</div>`;
    }
    actions = `<button class="btn" type="button" data-act="hint">${esc(t("btnHint"))}</button>
      <button class="btn" type="button" data-act="show">${esc(t("showAnswer"))}</button>
      ${more ? `<button class="btn" type="button" data-act="skip">${esc(t("skip"))}</button>` : ""}`;
  }
  actions += `<button class="btn ghost" type="button" data-act="exit">${esc(t("exit"))}</button>`;
  el.innerHTML = `<div class="head">${head}</div>${detail ? `<div class="detail">${detail}</div>` : ""}<div class="actions">${actions}</div>`;
  el.querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === "exit") return goto(i, false);
      if (a === "next" || a === "skip") return nextRetry();
      if (a === "hint") { r.hint = true; return renderCoach(); }
      if (a === "line") return playLine(i, S.evals[i].lines[0].pv);
      if (a === "show") {
        const c = new Chess(S.game.positions[i]);
        const mv = c.move({ from: res.best.slice(0, 2), to: res.best.slice(2, 4), promotion: res.best[4] });
        Object.assign(r, { status: "revealed", cls: "best", attemptFen: c.fen(), attemptMove: { from: mv.from, to: mv.to }, attemptSan: mv.san });
        return renderAll(true);
      }
    };
  });
}

async function retryMove(from, to) {
  const r = S.retry;
  if (r.status !== "trying") return;
  const i = r.queue[r.pos];
  const ply = S.game.plies[i];
  const before = S.evals[i];
  const c = new Chess(S.game.positions[i]);
  let mv;
  try {
    mv = c.move({ from, to, promotion: "q" });
  } catch {
    return renderBoard(false);
  }
  const uci = mv.from + mv.to + (mv.promotion || "");
  const fail = (msg) => {
    Object.assign(r, { status: "trying", msg, attemptFen: null, attemptMove: null });
    renderAll(false);
  };
  if (uci === ply.uci) return fail(t("retryGameMove"));
  Object.assign(r, { attemptFen: c.fen(), attemptMove: { from: mv.from, to: mv.to }, attemptSan: mv.san, msg: null });
  const forMover = (wp) => (ply.color === "w" ? wp : 1 - wp);
  let cls = null;
  if (uci === before.best) cls = "best";
  else {
    r.status = "checking";
    renderAll(true);
    const token = (r.token = Math.random());
    let ev = terminalEval(c.fen());
    if (!ev) {
      const eng = await getLiveEngine();
      S.liveToken++;
      eng.stop();
      // Capped at 1.5 s: the board is locked while this runs.
      ev = evalFromEngine(await eng.analyze(c.fen(), { depth: Math.max(12, S.depth - 2), multiPV: 1, movetime: 1500 }));
    }
    if (S.retry !== r || r.token !== token) return;
    const loss = Math.max(0, forMover(before.wp) - forMover(ev.wp));
    cls = loss <= 0.02 ? "excellent" : loss <= 0.05 ? "good" : null;
  }
  if (!cls) {
    // Say why when it's concrete: the attempt leaves something hanging.
    let why = "";
    try {
      const d = describeMove(S.game.positions[i], uci);
      if (d && d.hanging && UI_ENGLISH) why = ` It ${d.hanging.text}.`; // the coach's words are English
    } catch { /* no explanation */ }
    return fail(t("retryNotGood", mv.san, why));
  }
  r.status = "solved";
  r.cls = cls;
  renderAll(true);
}

// ---------------------------------------------------------------- wiring
$("#keyPrev").onclick = () => jumpKey(-1);
$("#keyNext").onclick = () => jumpKey(1);
$("#navStart").onclick = () => goto(0, false);
$("#navPrev").onclick = () => step(-1);
$("#navNext").onclick = () => step(1);
$("#navEnd").onclick = () => goto(Infinity, false);
$("#flipBtn").onclick = () => flip();
$("#arrowBtn").onclick = () => toggleBest();
$("#startReview").onclick = () => { switchTab("moves"); goto(1, true); };
$("#loadBtn").onclick = (e) => {
  e.stopPropagation();
  if (loadMenuOpen()) return returnToReview();
  showLoader();
  $("#loaderMethods :checked").focus();
};
function returnToReview() {
  ++loadRun;
  $("#loaderStatus").textContent = "";
  showView("review");
  $("#loadBtn").focus();
  noteReviewDone(S.game);
}
$("#loaderBack").onclick = returnToReview;
$("#loaderMethods").onchange = () => {
  ++loadRun;
  $("#loaderStatus").textContent = "";
  $("#loaderError").textContent = "";
  setLoaderMethod($("#loadByPlayer").checked);
};
$("#pasteForm").onsubmit = (e) => {
  e.preventDefault();
  loadText($("#pasteBox").value);
};
$("#searchForm").onsubmit = (e) => {
  e.preventDefault();
  findUserGames();
};
$("#sampleGame").onclick = loadSample;
// Start on the site searched last time.
$("#userSite").onchange = () => {
  ++searchRun;
  $("#recentList").replaceChildren();
  $("#searchStatus").textContent = "";
  if ($("#userBox").value.trim()) findUserGames();
};
store.get("fgr:userSite").then((v) => {
  if (v === "lichess" || v === "chesscom") $("#userSite").value = v;
});
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
$("#depth").onchange = async (e) => {
  S.depth = +e.target.value;
  await store.set("fgr:depth", S.depth);
  if (S.game) {
    const keep = S.cur;
    await startReview(S.game);
    goto(keep, false);
  }
};

/**
 * The user plays from the bottom and gets the left column of the report, whichever colour
 * they had. "The user" is the logged-in chess.com or Lichess account (whichever site the game
 * is from; either for a pasted PGN) or the player searched for; for a game they weren't in, the
 * site's own board orientation decides, else White.
 */
function orientForUser(game) {
  const h = game.headers || {};
  const norm = (s) => String(s || "").toLowerCase();
  const fromLichess = /^lichess-/.test(game.key || "");
  const mine = fromLichess ? [S.meLichess] : game.key ? [S.me] : [S.me, S.meLichess];
  const names = [S.searched, ...mine].filter(Boolean).map(norm);
  let color = null;
  if (names.includes(norm(h.White))) color = "w";
  else if (names.includes(norm(h.Black))) color = "b";
  else color = S.orientHint || "w";
  S.orientHint = null; // a hint applies to the game it came with only
  S.left = color;
  S.flipped = color === "b";
  board.setFlipped(S.flipped);
}

function flip() {
  S.flipped = !S.flipped;
  board.setFlipped(S.flipped);
  if (board.fen) renderMaterial(board.fen);
  renderEval();
  renderPlayers();
  renderKeyMoments();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsPop.hidden) return setSettingsOpen(false);
  if (e.key === "Escape" && !$("#loaderView").hidden && S.game) return returnToReview();
  if (e.key === "Escape" && EMBEDDED && !S.variation && !S.retry) return closeEmbedded();
  if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!S.game || $("#reviewView").hidden || loadMenuOpen()) return;
  const k = e.key;
  if (k === "ArrowRight") {
    if (!$("#tab-report").hidden) switchTab("moves");
    step(1);
  } else if (k === "ArrowLeft") step(-1);
  else if (k === "ArrowUp" || k === "Home") goto(0, false);
  else if (k === "ArrowDown" || k === "End") goto(Infinity, false);
  else if (k === "f" || k === "F") flip();
  else if (k === "b" || k === "B") toggleBest();
  else if (k === "n" || k === "N") jumpKey(1);
  else if (k === "p" || k === "P") jumpKey(-1);
  else if (k === "Escape" && S.variation) exitVariation();
  else if (k === "Escape" && S.retry) goto(S.retry.queue[S.retry.pos], false);
  else return;
  e.preventDefault();
});
$("#board").addEventListener(
  "wheel",
  (e) => {
    if (!S.game || $("#reviewView").hidden) return;
    e.preventDefault();
    step(e.deltaY > 0 ? 1 : -1);
  },
  { passive: false }
);

// ---------------------------------------------------------------- board theme
// The board and pieces picked in Settings (wood and Merida by default). Either can be "lichess":
// on Lichess games that uses the user's own Lichess board or pieces, elsewhere the default. A review follows the tab it came from: other
// open Lichess tabs may update the saved fallback, but never this review's appearance.
let sourceAppearance = null;
async function savedTheme(site, key) {
  return sourceAppearance?.site === site ? sourceAppearance.value : (await store.get(key)) || {};
}

const boardColorCache = new Map(); // board image URL -> Promise<{light, dark} | {} | null>

/** Light/dark square colours of a board image (cached per URL). */
function sampleBoardColors(url) {
  if (!boardColorCache.has(url)) boardColorCache.set(url, readBoardColors(url));
  return boardColorCache.get(url);
}

function readBoardColors(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        // Copy just the two pixels we need (centre of a8, a light square, and b8, a dark
        // one) onto a 2x1 canvas, then read them back in a single getImageData call.
        const s = img.width / 8;
        const c = document.createElement("canvas");
        c.width = 2;
        c.height = 1;
        const x = c.getContext("2d");
        x.drawImage(img, Math.floor(s * 0.5), Math.floor(s * 0.5), 1, 1, 0, 0, 1, 1);
        x.drawImage(img, Math.floor(s * 1.5), Math.floor(s * 0.5), 1, 1, 1, 0, 1, 1);
        const d = x.getImageData(0, 0, 2, 1).data;
        const rgb = (i) => `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`;
        resolve({ light: rgb(0), dark: rgb(4) });
      } catch {
        resolve({});
      }
    };
    img.onerror = () => {
      boardColorCache.delete(url); // allow a retry later (e.g. when back online)
      resolve(null);
    };
    img.src = url;
  });
}

// Lichess board and piece images (the user's Lichess theme, noted by content/lichess.js).
const LICHESS_ASSET = /^https:\/\/lichess1?\.org\/[\w./%-]+$/;
const cssColorOk = (v) => typeof v === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i.test(v);
let themeRun = 0; // only the latest applyTheme() call may set the theme

/** The user's Lichess board/pieces as a board theme, or null if none is known or valid. */
async function lichessTheme(t) {
  const theme = {};
  const p = t.pieces || {};
  const keys = ["w", "b"].flatMap((c) => ["p", "n", "b", "r", "q", "k"].map((r) => c + r));
  if (keys.every((k) => LICHESS_ASSET.test(p[k] || ""))) theme.pieceUrl = (color, type) => p[color + type];
  if (t.boardUrl && LICHESS_ASSET.test(t.boardUrl)) {
    theme.boardImage = t.boardUrl;
    // Lichess's own coordinate colours for the board, else sampled from the image.
    const colors = cssColorOk(t.light) && cssColorOk(t.dark) ? { light: t.light, dark: t.dark } : await sampleBoardColors(t.boardUrl);
    Object.assign(theme, colors || {});
  }
  return theme.pieceUrl || theme.boardImage ? theme : null;
}

/** Labels the "My Lichess …" options, noting when no Lichess theme has been seen yet. */
function labelLichessOptions(known) {
  for (const [sel, key] of [["#boardSel", "boardLichess"], ["#piecesSel", "piecesLichess"]]) {
    const opt = $(sel).querySelector?.('option[value="lichess"]');
    if (opt) opt.textContent = known ? t(key) : `${t(key)} (${t("lichessVisitFirst")})`;
  }
}
async function applyTheme() {
  const run = ++themeRun;
  const boardId = await store.get("fgr:board");
  const pieces = await store.get("fgr:pieces");
  const lt = await savedTheme("lichess", "fgr:themeLichess");
  const wantsLichess = boardId === "lichess" || pieces === "lichess";
  const site = S.site === "lichess" && wantsLichess ? await lichessTheme(lt) : null;
  if (run !== themeRun) return; // a newer call (e.g. the game turned out to be from Lichess) won
  labelLichessOptions(!!(lt.boardUrl || lt.pieces));
  const own = builtInLook(boardId, pieces);
  $("#boardSel").value = boardId === "lichess" ? "lichess" : own.id;
  $("#piecesSel").value = pieces === "lichess" ? "lichess" : own.set;
  const theme = { ...own };
  if (site && boardId === "lichess" && site.boardImage) {
    Object.assign(theme, { boardImage: site.boardImage, light: site.light || own.light, dark: site.dark || own.dark });
  }
  if (site && pieces === "lichess" && site.pieceUrl) theme.pieceUrl = site.pieceUrl;
  board.setTheme(theme);
}

$("#boardSel").onchange = async (e) => {
  await store.set("fgr:board", e.target.value);
  applyTheme();
};
$("#piecesSel").onchange = async (e) => {
  await store.set("fgr:pieces", e.target.value);
  applyTheme();
};
if (hasChrome && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes["fgr:themeLichess"] || changes["fgr:board"] || changes["fgr:pieces"]) applyTheme();
    if (changes["fgr:ratePrompt"]) $("#rateBar").hidden = true;
  });
}

// ---------------------------------------------------------------- support link
// Small and opt-in: a footer link and a line in Settings, shown only when support.js has a URL.
if (self.SUPPORT_URL) {
  const panel = $("#kofiPanel");
  const btn = $("#supportBtn");
  const setOpen = (open) => {
    if (open && !$("#kofiFrame").src) $("#kofiFrame").src = self.SUPPORT_PANEL_URL; // load on first open only
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  btn.hidden = false;
  btn.onclick = () => setOpen(panel.hidden);
  $("#kofiClose").onclick = () => setOpen(false);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      e.stopImmediatePropagation();
      setOpen(false);
    }
  }, true);
  document.querySelectorAll("a.support-link").forEach((a) => {
    a.href = self.SUPPORT_PANEL_URL; // plain link as a fallback (e.g. middle-click)
    a.onclick = (e) => {
      e.preventDefault();
      if (!settingsPop.hidden) setSettingsOpen(false); // clicked from inside the Settings menu
      setOpen(true);
    };
  });
  $("#supportSettings").hidden = false;
  $("#supportFooter").hidden = false;
}

// ---------------------------------------------------------------- rating prompt
// The background claims each rating milestone once across every review window.
// The store this copy came from: Firefox pages run at moz-extension:// (AMO finds the add-on by its
// ID, the gecko id in tools/package-firefox.mjs).
const FIREFOX_REVIEWS = "https://addons.mozilla.org/firefox/addon/free-chess-review@gabe-vand/reviews/";
const rateBar = $("#rateBar");
function reviewId(game) {
  if (game.key) return game.key;
  // Pasted PGNs have no key: identify them by their moves (a small string hash).
  const s = game.startFen + " " + game.plies.map((p) => p.san).join(" ");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return "pgn:" + (h >>> 0).toString(36) + ":" + game.plies.length;
}
async function noteReviewDone(game) {
  if (!hasChrome || !reviewOpened || !S.done || !game) return;
  try {
    if (new URLSearchParams(location.search).has("noprompt") || await store.get("fgr:screenshotMode")) return;
    const result = await chrome.runtime.sendMessage({
      type: "record-reviewed-game",
      id: reviewId(game),
      canShowPrompt: S.game === game && canShowRatePrompt(),
    });
    if (result?.milestone && S.game === game && canShowRatePrompt()) rateBar.hidden = false;
  } catch {
    /* storage unavailable: no prompt */
  }
}
function canShowRatePrompt() {
  return reviewVisible && !document.hidden && !$("#reviewView").hidden && rateBar.hidden;
}
$("#rateYes").onclick = () => {
  store.set("fgr:ratePrompt", "rated");
  rateBar.hidden = true;
  const url = location.protocol === "moz-extension:"
    ? FIREFOX_REVIEWS
    : `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;
  chrome.tabs.create({ url });
};
$("#rateNo").onclick = () => { rateBar.hidden = true; };
$("#rateNever").onclick = () => {
  store.set("fgr:ratePrompt", "never");
  rateBar.hidden = true;
};
document.addEventListener("visibilitychange", () => {
  if (canShowRatePrompt()) noteReviewDone(S.game);
});

// ---------------------------------------------------------------- settings menu
// "Review this game" prompt on chess.com after a game ends (on by default), and where
// reviews open from chess.com (over the page by default).
(async () => {
  const box = $("#autoPopup");
  box.checked = (await store.get("fgr:autoPopup")) !== false;
  box.onchange = () => store.set("fgr:autoPopup", box.checked);
  const snd = $("#moveSounds");
  snd.checked = soundsOn = (await store.get("fgr:sounds")) !== false;
  snd.onchange = () => store.set("fgr:sounds", (soundsOn = snd.checked));
  const pre = $("#preAnalyse");
  pre.checked = (await store.get("fgr:preAnalyse")) !== false;
  pre.onchange = () => store.set("fgr:preAnalyse", pre.checked);
  const mode = $("#openMode");
  mode.value = (await store.get("fgr:openMode")) === "newtab" ? "newtab" : "overlay";
  mode.onchange = () => store.set("fgr:openMode", mode.value);
})();
// Low-time warnings (content/clock.js), same keys and defaults as the toolbar popup: off by
// default; when on, when they start (3-15 s) and how they warn. At least one way stays ticked.
// Redrawn from storage on every change, so this menu and the popup always agree.
const LOW_KEYS = ["fgr:lowTime", "fgr:lowTimeAt", "fgr:lowTimeFlash", "fgr:lowTimeNumber", "fgr:lowTimeVoice"];
const LOW_WAYS = [["lowTimeFlash", true], ["lowTimeNumber", false], ["lowTimeVoice", false]];
async function showLowTime() {
  const v = {};
  for (const k of LOW_KEYS) v[k] = await store.get(k);
  const on = v["fgr:lowTime"] === true;
  $("#lowTime").setAttribute("aria-pressed", String(on));
  $("#lowTimeOptions").hidden = !on;
  $("#lowTimeAt").value = String(Math.min(15, Math.max(3, Number(v["fgr:lowTimeAt"]) || 10)));
  $("#lowTimeAtValue").textContent = $("#lowTimeAt").value + "s";
  for (const [id, fallback] of LOW_WAYS) {
    const w = v["fgr:" + id];
    $("#" + id).checked = typeof w === "boolean" ? w : fallback;
  }
}
showLowTime();
$("#lowTime").onclick = () => {
  const on = $("#lowTime").getAttribute("aria-pressed") !== "true";
  $("#lowTime").setAttribute("aria-pressed", String(on));
  $("#lowTimeOptions").hidden = !on;
  store.set("fgr:lowTime", on);
};
$("#lowTimeAt").oninput = () => ($("#lowTimeAtValue").textContent = $("#lowTimeAt").value + "s");
$("#lowTimeAt").onchange = () => store.set("fgr:lowTimeAt", Number($("#lowTimeAt").value));
for (const [id] of LOW_WAYS) {
  const el = $("#" + id);
  el.onchange = () => {
    if (!LOW_WAYS.some(([w]) => $("#" + w).checked)) el.checked = true;
    store.set("fgr:" + id, el.checked);
  };
}
if (hasChrome && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && LOW_KEYS.some((k) => k in changes)) showLowTime();
  });
}
const settingsBtn = $("#settingsBtn");
const settingsPop = $("#settingsPop");
function setSettingsOpen(open) {
  if (open && loadMenuOpen()) returnToReview();
  settingsPop.hidden = !open;
  settingsBtn.setAttribute("aria-expanded", String(open));
}
settingsBtn.onclick = (e) => {
  e.stopPropagation();
  setSettingsOpen(settingsPop.hidden);
};
document.addEventListener("click", (e) => {
  if (!settingsPop.hidden && !e.target.closest("#settingsPop, #settingsBtn")) setSettingsOpen(false);
  if (loadMenuOpen() && e.target.isConnected && !e.target.closest("#loadPop, #loaderView")) returnToReview();
});

// ---------------------------------------------------------------- embedded in chess.com
// When shown over chess.com (in a frame), Esc closes the overlay.
const EMBEDDED = window.top !== window;
let reviewOpened = !EMBEDDED;
let reviewVisible = !EMBEDDED;
document.body.classList.toggle("embedded", EMBEDDED);
const supportedParent = /^https:\/\/(www\.chess\.com|lichess\.org)$/;
const framingOrigin = location.ancestorOrigins?.[0] || (document.referrer && new URL(document.referrer).origin);
let parentOrigin = supportedParent.test(framingOrigin) ? framingOrigin : "https://www.chess.com";
function notifyParent(type) {
  window.parent.postMessage({ type }, parentOrigin);
}
if (EMBEDDED) {
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || !supportedParent.test(event.origin)) return;
    if (event.data?.type === "fgr-review-opened") {
      parentOrigin = event.origin;
      if (event.data.appearance) {
        sourceAppearance = event.data.appearance;
        applyTheme();
      }
      reviewOpened = reviewVisible = true;
      noteReviewDone(S.game);
    } else if (event.data?.type === "fgr-review-closed") {
      reviewVisible = false;
      rateBar.hidden = true;
    }
  });
}
function closeEmbedded() {
  notifyParent("fgr-close");
}

let booted = false; // the game Free Review opened this page for has loaded (or failed to)
async function boot() {
  S.depth = (await store.get("fgr:depth")) || 16;
  $("#depth").value = String(S.depth);
  const params = new URLSearchParams(location.search);
  let payload = null;
  const key = location.hash.slice(1);
  // #sample (welcome page): the bundled Opera Game instead of a stored payload.
  if (key === "sample") {
    try {
      payload = { pgn: await samplePgn() };
    } catch {
      /* fall through to the loader */
    }
  } else if (key && hasChrome && chrome.storage.session) {
    payload = (await chrome.storage.session.get(key))[key] || null;
  }
  if (!payload && params.get("pgn")) payload = { pgn: params.get("pgn") };
  if (!payload && params.get("url")) payload = { url: params.get("url") };
  sourceAppearance ||= payload?.appearance || null;
  applyTheme();
  // The user's own username on each site (the payload's is for the site the game is from).
  const fromLichess = !!(payload && payload.url && parseLichessUrl(payload.url));
  S.me = (!fromLichess && payload && payload.me) || (await store.get("fgr:me")) || null;
  S.meLichess = (fromLichess && payload.me) || (await store.get("fgr:meLichess")) || null;
  if (fromLichess) setSite("lichess");
  const input = (payload?.pgn || payload?.url)?.trim();
  showLoader(null, { pending: !!input });
  if (!input) return void (booted = true);
  const loaded = await loadText(input, payload);
  booted = true;
  if (loaded === false && payload.confirmedFinished && EMBEDDED) notifyParent("fgr-load-failed");
}

boot();
