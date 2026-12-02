import { Chess } from "../lib/chess.js";
import { Board } from "./board.js";
import { iconSvg, COLORS } from "./icons.js";
import { createWorkerEngine } from "../core/engine.js";
import { gameFromPgn, uciLineToSan } from "../core/game.js";
import { evaluateGame, classifyGame, summarize, makeBook, ANALYSIS_VERSION } from "../core/analyzer.js";
import { LABELS, CLASSES, winProb, terminalEval, evalFromEngine } from "../core/classify.js";
import { parseGameUrl, fetchGame, recentGames, gameFromArchive } from "../core/chesscom.js";

const ENGINE_URL = new URL("../engine/stockfish-19-lite-single.js", import.meta.url).href;
const $ = (sel) => document.querySelector(sel);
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
  showEngineArrow: localStorage.getItem("fgr:showBest") === "1",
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

async function getMainEngine() {
  if (!mainEngine) mainEngine = createWorkerEngine(ENGINE_URL, { hash: 32 });
  return mainEngine;
}
async function getLiveEngine() {
  if (!liveEngine) liveEngine = createWorkerEngine(ENGINE_URL, { hash: 32 });
  return liveEngine;
}
async function getBook() {
  if (!S.book) {
    const res = await fetch(new URL("../data/openings.json", import.meta.url));
    S.book = makeBook(await res.json());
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
    renderBestLabel(null, null);
    return renderRetryBoard(animate);
  }
  const fen = currentFen();
  let shownEval = null;
  const st = { fen, interactive: true, arrows: [], check: kingInCheck(fen) };
  const v = S.variation;
  if (v && v.idx > 0) {
    const m = v.moves[v.idx - 1];
    st.lastMove = { from: m.from, to: m.to };
    st.castleRook = castleRook(m);
    const ev = S.live && S.live.fen === fen ? S.live.ev : null;
    shownEval = ev;
    if (S.showEngineArrow && ev && ev.best) st.arrows.push({ from: ev.best.slice(0, 2), to: ev.best.slice(2, 4), kind: "engine" });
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
      }
    }
    const ev = S.evals[k];
    shownEval = ev;
    if (S.showEngineArrow && ev && ev.best) st.arrows.push({ from: ev.best.slice(0, 2), to: ev.best.slice(2, 4), kind: "engine" });
  }
  st.animate = animate;
  board.render(st);
  renderBestLabel(fen, shownEval);
}

/** The "Show best move" button: names the engine's move for the position on the board. */
function renderBestLabel(fen, ev) {
  const btn = $("#arrowBtn");
  if (!btn) return;
  const retrying = !!S.retry;
  btn.disabled = retrying;
  btn.classList.toggle("on", S.showEngineArrow && !retrying);
  btn.setAttribute("aria-pressed", String(S.showEngineArrow && !retrying));
  const label = $("#bestLabel");
  if (retrying) {
    label.textContent = "Best move hidden while you retry";
    return;
  }
  if (!S.showEngineArrow) {
    label.textContent = "Show best move";
    return;
  }
  if (fen && ev && ev.terminal) {
    label.textContent = "Game over: no moves";
    return;
  }
  if (!fen || !ev || !ev.best) {
    label.textContent = "Best move: thinking…";
    return;
  }
  const line = ev.lines && ev.lines[0];
  label.innerHTML = `Best move: <b>${esc(uciToSan(fen, ev.best))}</b> <span class="best-score">${esc(fmtScore(line || ev))}</span>`;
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
  const mk = (color) => {
    const name = color === "w" ? h.White || "White" : h.Black || "Black";
    const elo = color === "w" ? h.WhiteElo : h.BlackElo;
    const a = acc ? acc[color] : null;
    const score = res ? (color === "w" ? res.split("-")[0] : res.split("-")[1]) : "";
    return `<span class="swatch ${color}"></span><span>${esc(name)}</span>${elo ? `<span class="rating">(${esc(elo)})</span>` : ""}
      ${score ? `<span class="result">${esc(score.replace("1/2", "½"))}</span>` : ""}
      ${a != null ? `<span class="accchip" title="Accuracy">${a.toFixed(1)}%</span>` : ""}`;
  };
  $("#pTop").innerHTML = mk(S.flipped ? "w" : "b");
  $("#pBottom").innerHTML = mk(S.flipped ? "b" : "w");
}

const PHRASE = {
  brilliant: "is brilliant!", great: "is a great move!", best: "is the best move", excellent: "is excellent",
  good: "is good", book: "is a book move", inaccuracy: "is an inaccuracy", mistake: "is a mistake",
  miss: "is a miss", blunder: "is a blunder", forced: "is the only legal move",
};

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
    el.innerHTML = `
      <div class="head"><b>Exploring a line</b>
        <span class="score ${whiteBetter(ev) ? "white" : ""}">${fmtScore(ev)}</span></div>
      <div class="detail variation">${moves}</div>
      <div class="actions"><button class="btn" id="backToGame" type="button">↩ Back to game</button></div>`;
    el.querySelector("#backToGame").onclick = () => exitVariation();
    el.querySelectorAll(".vm").forEach((n) => (n.onclick = () => { v.idx = +n.dataset.vi; onNodeChange(false); }));
    return;
  }
  const k = S.cur;
  if (k === 0) {
    el.innerHTML = `<div class="head"><b>Starting position</b></div>
      <div class="detail">${S.opening ? `Opening: <b>${esc(S.opening.name)}</b> (${esc(S.opening.eco)})` : "Use → or click a move to walk through the game. Drag pieces to try your own ideas."}</div>`;
    return;
  }
  const ply = S.game.plies[k - 1];
  const r = S.results[k - 1];
  const num = ply.color === "w" ? `${ply.moveNumber}.` : `${ply.moveNumber}…`;
  if (!r) {
    el.innerHTML = `<div class="head"><b>${num} ${esc(ply.san)}</b><span class="score">…</span></div><div class="detail muted">Analyzing…</div>`;
    return;
  }
  const after = S.evals[k];
  const before = S.evals[k - 1];
  let detail = "";
  const bestSan = uciToSan(ply.fenBefore, r.best);
  const notTop = !["best", "brilliant", "great", "book", "forced"].includes(r.cls);
  if (r.cls === "book") {
    const nm = S.book && S.book.name(ply.fenAfter);
    detail = nm ? `${esc(nm[1])} (${esc(nm[0])})` : "Known opening theory.";
  } else if (r.cls === "brilliant") {
    detail = `A strong sacrifice: it gives up material, and it's the right call.`;
  } else if (r.cls === "great") {
    detail = `The only good move here. Every other option was much worse.`;
  } else if (r.cls === "miss") {
    detail = `Your opponent just made a mistake, and this lets them off the hook.`;
  }
  if (notTop && bestSan) {
    const bestLine = before && before.lines && before.lines[0];
    detail += `${detail ? "<br>" : ""}Best was <b>${esc(bestSan)}</b>${bestLine ? ` (${fmtScore(bestLine)})` : ""}.`;
  }
  // Mate commentary
  const mover = ply.color;
  if (before && before.mate != null && Math.sign(before.mate) === (mover === "w" ? 1 : -1) && !(after && after.mate != null && Math.sign(after.mate) === Math.sign(before.mate))) {
    detail += `<br>There was a forced mate in ${Math.abs(before.mate)}.`;
  }
  if (after && after.mate != null && after.mate !== 0 && Math.sign(after.mate) === (mover === "w" ? -1 : 1)) {
    detail += `<br>This allows mate in ${Math.abs(after.mate)}.`;
  }
  const actions = [];
  if (LEARN_CLASSES.includes(r.cls) && r.best) actions.push(`<button class="btn" type="button" data-act="retry">↻ Retry</button>`);
  if (notTop && r.best) actions.push(`<button class="btn" type="button" data-act="best">Show best line</button>`);
  actions.push(`<button class="btn" type="button" data-act="cont">Engine continuation</button>`);
  el.innerHTML = `
    <div class="head">${iconSvg(r.cls)}<span><b>${num} ${esc(ply.san)}</b> ${PHRASE[r.cls]}</span>
      <span class="score ${whiteBetter(after) ? "white" : ""}">${fmtScore(after)}</span></div>
    ${detail ? `<div class="detail">${detail}</div>` : ""}
    <div class="actions">${actions.join("")}</div>`;
  el.querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.act === "retry") startRetry([k - 1]);
      if (b.dataset.act === "best" && before && before.lines[0]) playLine(k - 1, before.lines[0].pv);
      if (b.dataset.act === "cont" && after && after.lines[0]) playLine(k, after.lines[0].pv);
    };
  });
}

function renderLines() {
  const el = $("#lines");
  if (!S.game) return (el.innerHTML = "");
  if (S.retry && S.retry.status !== "revealed" && S.retry.status !== "solved") {
    el.innerHTML = `<div class="hint">Engine lines are hidden while you solve.</div>`;
    return;
  }
  const fen = currentFen();
  const v = S.variation;
  let ev;
  if (v && v.idx > 0) ev = S.live && S.live.fen === fen ? S.live.ev : null;
  else ev = S.evals[S.cur];
  if (!ev) {
    el.innerHTML = `<div class="hint">${v ? "Engine thinking…" : "Waiting for engine…"}</div>`;
    return;
  }
  if (ev.terminal) {
    el.innerHTML = `<div class="hint">Game over: ${esc(ev.terminal)}</div>`;
    return;
  }
  el.innerHTML = ev.lines
    .map(
      (l, i) => `<div class="line" data-i="${i}" title="Click to play this line on the board">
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
    html += `<button type="button" class="mv ${r ? "c-" + r.cls : ""}" data-k="${i + 1}" title="${r ? LABELS[r.cls] : ""}">${icon}${esc(p.san)}</button>`;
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
    <rect width="${W}" height="${H}" fill="#403d39"/>
    <path d="${area}" fill="#ecebe8"/>
    <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#8a8f98" stroke-width="0.6" stroke-dasharray="3 3"/>
    <line x1="${cx}" y1="0" x2="${cx}" y2="${H}" stroke="#81b64c" stroke-width="1.4"/>
    ${marks}
  </svg>`;
  el.querySelector("svg").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    goto(Math.round(((e.clientX - r.left) / r.width) * N), false);
  };
}

function renderReport() {
  if (!S.game) return;
  const h = S.game.headers || {};
  const acc = S.summary && S.summary.accuracy;
  const rating = S.summary && S.summary.rating;
  const card = (c) => `<div class="card"><div class="name">${esc(c === "w" ? h.White || "White" : h.Black || "Black")}</div>
    <div class="num">${acc && acc[c] != null ? acc[c].toFixed(1) : "–"}</div><div class="lbl">Accuracy</div>
    <div class="elo" title="Estimated rating for this one game, from accuracy and average centipawn loss">
      Game rating <b>${rating && rating[c] ? rating[c] : "–"}</b></div></div>`;
  $("#accuracy").innerHTML = card("w") + card("b");
  renderPhases();
  renderKeyMoments();
  const counts = (S.summary && S.summary.counts) || { w: {}, b: {} };
  $("#counts").innerHTML = CLASSES.filter((c) => c !== "forced")
    .map((c) => {
      const w = counts.w[c] || 0;
      const b = counts.b[c] || 0;
      return `<tr class="${w + b === 0 ? "zero" : ""}"><td class="n" style="color:${w ? COLORS[c] : ""}">${w}</td>
        <td class="mid">${iconSvg(c)}<span>${LABELS[c]}</span></td>
        <td class="n" style="color:${b ? COLORS[c] : ""}">${b}</td></tr>`;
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
  p.querySelector(".ptext").textContent = note || `Analyzing with Stockfish 19 · ${done} / ${total} positions · depth ${S.depth}`;
}

function renderSource() {
  const g = S.game;
  if (!g) return ($("#srcInfo").textContent = "");
  const h = g.headers || {};
  const bits = [h.Date && h.Date.replace(/\./g, "-"), h.TimeControl && fmtTc(h.TimeControl), h.Termination].filter(Boolean);
  $("#srcInfo").innerHTML = (g.source ? `<a href="${esc(g.source)}" target="_blank" rel="noopener">View on chess.com</a> · ` : "") + esc(bits.join(" · "));
}
function fmtTc(tc) {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc);
  if (!m) return tc.includes("/") ? "Daily" : tc;
  const base = +m[1];
  return `${base >= 60 ? base / 60 + " min" : base + "s"}${m[2] ? " + " + m[2] + "s" : ""}`;
}

// ---------------------------------------------------------------- navigation
function goto(k, animate) {
  if (!S.game) return;
  const max = S.game.positions.length - 1;
  k = Math.max(0, Math.min(max, k));
  const wasVar = !!S.variation;
  S.variation = null;
  S.retry = null;
  S.live = null;
  S.liveToken++;
  const anim = animate && !wasVar && k === S.cur + 1;
  S.cur = k;
  renderAll(anim);
}

function step(dir) {
  if (S.retry) return goto(S.retry.queue[S.retry.pos] + (dir > 0 ? 1 : 0), false);
  const v = S.variation;
  if (v) {
    if (dir > 0 && v.idx < v.moves.length) { v.idx++; return onNodeChange(true); }
    if (dir < 0) {
      v.idx--;
      if (v.idx <= 0) return exitVariation();
      return onNodeChange(false);
    }
    return;
  }
  goto(S.cur + dir, dir > 0);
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

function legalTargets(square) {
  if (!S.game) return [];
  if (S.retry && S.retry.status !== "trying") return [];
  try {
    return new Chess(S.retry ? S.game.positions[S.retry.queue[S.retry.pos]] : currentFen()).moves({ square, verbose: true }).map((m) => m.to);
  } catch {
    return [];
  }
}

function userMove({ from, to }) {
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
  switchTab("moves");
  onNodeChange(true);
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
  S.game = game;
  S.evals = [];
  S.results = [];
  S.summary = null;
  S.opening = null;
  S.cur = 0;
  S.variation = null;
  S.live = null;
  S.done = false;
  showView("review");
  switchTab("report");
  renderSource();
  renderPlayers();
  renderMoveList();
  renderReport();
  renderAll(false);
  if (game.warning) console.warn(game.warning);
  if (!game.plies.length) {
    renderProgress(0, 1, "This game has no moves to analyze.");
    return;
  }

  await getBook();
  const cacheKey = game.key ? `${game.key}:d${S.depth}` : null;
  const cached = cacheKey && (await cacheGet(cacheKey));
  if (cached && cached.evals.length === game.positions.length) {
    S.evals = cached.evals;
    finishAnalysis();
    return;
  }

  renderProgress(0, game.positions.length, "Starting Stockfish…");
  let engine;
  try {
    engine = await getMainEngine();
  } catch (e) {
    renderProgress(0, 1, "Couldn't start the engine: " + e.message);
    return;
  }
  if (runId !== S.runId) return;
  let lastPaint = 0;
  const evals = await evaluateGame(game, engine, {
    depth: S.depth,
    isCancelled: () => runId !== S.runId,
    onProgress: (i, ev) => {
      if (runId !== S.runId) return;
      S.evals = ev;
      renderProgress(i + 1, game.positions.length);
      const now = performance.now();
      if (now - lastPaint > 250 || i + 1 === game.positions.length) {
        lastPaint = now;
        reclassify();
        renderMoveList();
        renderReport();
        renderGraph();
        renderPlayers();
        if (!S.variation) { renderEval(); renderCoach(); renderLines(); renderBoard(false); }
      }
    },
  });
  if (!evals || runId !== S.runId) return;
  S.evals = evals;
  if (cacheKey) cachePut(cacheKey, evals);
  finishAnalysis();
}

function finishAnalysis() {
  S.done = true;
  reclassify();
  renderProgress(1, 1);
  renderMoveList();
  renderReport();
  renderPlayers();
  renderAll(false);
}

// ---------------------------------------------------------------- loading games
function showView(name) {
  $("#loaderView").hidden = name !== "loader";
  $("#reviewView").hidden = name !== "review";
}

function showLoader(err) {
  showView("loader");
  const e = $("#loaderError");
  e.hidden = !err;
  e.textContent = err || "";
  if (!S.game) board.render({ fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", interactive: false });
}

async function loadFromPayload(payload) {
  const ref = payload.url ? parseGameUrl(payload.url) : null;
  if (payload.pgn) return gameFromPgn(payload.pgn);
  if (ref) return fetchGame(ref);
  throw new Error("Open a finished game on chess.com (its URL has /game/…), or paste the game's PGN.");
}

async function loadText(text) {
  text = text.trim();
  if (!text) return;
  $("#loaderError").hidden = true;
  try {
    let game;
    if (/^https?:\/\//.test(text)) {
      const ref = parseGameUrl(text);
      if (!ref) throw new Error("That doesn't look like a chess.com game link.");
      game = await fetchGame(ref);
    } else {
      game = gameFromPgn(text);
      if (!game.plies.length) throw new Error("Couldn't read any moves from that PGN.");
    }
    startReview(game);
  } catch (e) {
    showLoader(e.message || String(e));
  }
}

async function findUserGames() {
  const name = $("#userBox").value.trim();
  if (!name) return;
  const list = $("#recentList");
  list.innerHTML = `<li class="muted">Loading…</li>`;
  try {
    const games = await recentGames(name);
    if (!games.length) {
      list.innerHTML = `<li class="muted">No recent standard games found.</li>`;
      return;
    }
    list.innerHTML = games
      .map((g, i) => {
        const res = g.white.result === "win" ? "1-0" : g.black.result === "win" ? "0-1" : "½-½";
        const d = new Date(g.endTime * 1000).toLocaleDateString();
        return `<li><button type="button" data-i="${i}">
          <span class="who">${esc(g.white.username)} <span class="meta">(${g.white.rating})</span> vs ${esc(g.black.username)} <span class="meta">(${g.black.rating})</span><br>
          <span class="meta">${esc(g.timeClass)} · ${d}</span></span><span class="res">${res}</span></button></li>`;
      })
      .join("");
    list.querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        const g = gameFromArchive(games[+b.dataset.i]);
        const me = name.toLowerCase();
        S.flipped = games[+b.dataset.i].black.username.toLowerCase() === me;
        board.setFlipped(S.flipped);
        startReview(g);
      };
    });
  } catch (e) {
    list.innerHTML = `<li class="error">${esc(e.message)}</li>`;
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
  const name = bottom === "w" ? (S.game.headers.White || "White") : (S.game.headers.Black || "Black");
  el.innerHTML = `<h3>Key moments</h3>
    ${learn.length ? `<button class="btn wide learn" type="button" id="learnBtn">↻ Learn from ${esc(name)}'s mistakes (${learn.length})</button>` : ""}
    <div class="km-list">${ks
      .map((i) => {
        const p = S.game.plies[i];
        const r = S.results[i];
        const num = p.color === "w" ? `${p.moveNumber}.` : `${p.moveNumber}…`;
        return `<button type="button" class="km" data-k="${i + 1}">${iconSvg(r.cls)}<span><b>${num} ${esc(p.san)}</b> ${LABELS[r.cls]}</span>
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
function moveAccuracy(loss) {
  const diff = loss * 100;
  const a = diff <= 0 ? 100 : 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, a));
}
function renderPhases() {
  const el = $("#phases");
  if (!S.summary || !S.summary.accuracy) {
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
    acc[phase][p.color].push(moveAccuracy(r.loss));
  });
  const icon = (a) => (a >= 95 ? "best" : a >= 85 ? "excellent" : a >= 75 ? "good" : a >= 60 ? "inaccuracy" : a >= 45 ? "mistake" : "blunder");
  const cell = (xs) => {
    if (!xs.length) return `<td class="n">–</td>`;
    const a = xs.reduce((s, x) => s + x, 0) / xs.length;
    return `<td class="n" title="${a.toFixed(1)}% over ${xs.length} moves">${iconSvg(icon(a))}</td>`;
  };
  el.innerHTML = `<table class="counts phases">${["opening", "middlegame", "endgame"]
    .map((ph) => `<tr>${cell(acc[ph].w)}<td class="mid">${ph[0].toUpperCase() + ph.slice(1)}</td>${cell(acc[ph].b)}</tr>`)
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
  board.render(st);
}

const PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
function renderRetryCoach(el) {
  const r = S.retry;
  const i = r.queue[r.pos];
  const ply = S.game.plies[i];
  const res = S.results[i];
  const side = ply.color === "w" ? "White" : "Black";
  const num = ply.color === "w" ? `${ply.moveNumber}.` : `${ply.moveNumber}…`;
  const counter = r.queue.length > 1 ? `<span class="score">${r.pos + 1} / ${r.queue.length}</span>` : "";
  const more = r.pos + 1 < r.queue.length;
  let head, detail = "", actions = "";
  if (r.status === "solved" || r.status === "revealed") {
    head = `${iconSvg(r.cls)}<span><b>${esc(r.attemptSan)}</b> ${r.status === "solved" ? PHRASE[r.cls] : "was the best move"}</span>${counter}`;
    detail = r.status === "solved" ? (r.cls === "best" ? "Exactly what the engine wanted." : "Not the engine's top choice, but it keeps the advantage.") : "";
    actions = `<button class="btn primary" type="button" data-act="next">${more ? "Next mistake →" : "Done"}</button>
      <button class="btn" type="button" data-act="line">See the line</button>`;
  } else {
    head = `${iconSvg(res.cls)}<span>Find a better move for <b>${side}</b></span>${counter}`;
    detail = `In the game, <b>${num} ${esc(ply.san)}</b> was ${/^[aeiou]/i.test(LABELS[res.cls]) ? "an" : "a"} ${LABELS[res.cls].toLowerCase()}.`;
    if (r.status === "checking") detail += `<div class="retry-msg">Checking ${esc(r.attemptSan)}…</div>`;
    else if (r.msg) detail += `<div class="retry-msg bad">${esc(r.msg)}</div>`;
    if (r.hint && res.best) {
      const piece = new Chess(S.game.positions[i]).get(res.best.slice(0, 2));
      if (piece) detail += `<div class="retry-msg">Hint: look at your ${PIECE_NAMES[piece.type]} on ${res.best.slice(0, 2)}.</div>`;
    }
    actions = `<button class="btn" type="button" data-act="hint">Hint</button>
      <button class="btn" type="button" data-act="show">Show answer</button>
      ${more ? `<button class="btn" type="button" data-act="skip">Skip</button>` : ""}`;
  }
  actions += `<button class="btn ghost" type="button" data-act="exit">Exit</button>`;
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
  if (uci === ply.uci) return fail("That's the move from the game. Look for something better.");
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
      ev = evalFromEngine(await eng.analyze(c.fen(), { depth: Math.max(12, S.depth - 2), multiPV: 1 }));
    }
    if (S.retry !== r || r.token !== token) return;
    const loss = Math.max(0, forMover(before.wp) - forMover(ev.wp));
    cls = loss <= 0.02 ? "excellent" : loss <= 0.05 ? "good" : null;
  }
  if (!cls) return fail(`${mv.san} isn't good enough. Try again.`);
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
$("#arrowBtn").onclick = () => toggleArrow();
$("#startReview").onclick = () => { switchTab("moves"); goto(1, true); };
$("#loadBtn").onclick = () => showLoader();
$("#pasteGo").onclick = () => loadText($("#pasteBox").value);
$("#userGo").onclick = () => findUserGames();
$("#userBox").addEventListener("keydown", (e) => e.key === "Enter" && findUserGames());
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

function flip() {
  S.flipped = !S.flipped;
  board.setFlipped(S.flipped);
  renderEval();
  renderPlayers();
  renderKeyMoments();
}
function toggleArrow() {
  if (S.retry) return;
  S.showEngineArrow = !S.showEngineArrow;
  localStorage.setItem("fgr:showBest", S.showEngineArrow ? "1" : "0");
  renderBoard(false);
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsPop.hidden) return setSettingsOpen(false);
  if (e.key === "Escape" && EMBEDDED && !S.variation && !S.retry) return closeEmbedded();
  if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!S.game || $("#reviewView").hidden) return;
  const k = e.key;
  if (k === "ArrowRight") step(1);
  else if (k === "ArrowLeft") step(-1);
  else if (k === "ArrowUp" || k === "Home") goto(0, false);
  else if (k === "ArrowDown" || k === "End") goto(Infinity, false);
  else if (k === "f" || k === "F") flip();
  else if (k === "a" || k === "A") toggleArrow();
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
const THEME_PREFIX = "https://images.chesscomfiles.com/chess-themes/";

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

async function applyTheme() {
  const mode = (await store.get("fgr:themeMode")) || "chesscom";
  const t = (await store.get("fgr:theme")) || {};
  const sel = $("#themeSel");
  sel.value = mode;
  const has = !!(t.boardUrl || t.pieceTemplate || t.background);
  sel.options[0].textContent = has ? "My chess.com theme" : "My chess.com theme (visit chess.com first)";
  applyBackground(mode === "chesscom" ? t.background : null);
  if (mode !== "chesscom" || !has) return board.setTheme(null);
  const theme = {};
  if (t.pieceTemplate && t.pieceTemplate.startsWith(THEME_PREFIX)) {
    theme.pieceUrl = (color, type) => t.pieceTemplate.replace("{p}", color + type);
  }
  if (t.boardUrl && t.boardUrl.startsWith(THEME_PREFIX)) {
    // The colours only tint the coordinate labels; keep the board image even if sampling fails.
    const colors = await sampleBoardColors(t.boardUrl);
    Object.assign(theme, { boardImage: t.boardUrl }, colors || {});
  }
  board.setTheme(theme);
}

/** Paints the user's chess.com page background behind the review (validated values only). */
function applyBackground(bg) {
  const st = document.body.style;
  const ok = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
  const image = bg && typeof bg.image === "string" && bg.image.startsWith(THEME_PREFIX + "backgrounds/") ? bg.image : null;
  const color = bg && ok(bg.color, /^rgba?([d.,s]+)$/);
  document.body.classList.toggle("has-bg", !!(image || color));
  st.setProperty("--user-bg-color", color || "");
  st.setProperty("--user-bg-image", image ? `url("${image}")` : "none");
  st.setProperty("--user-bg-size", (bg && ok(bg.size, /^[ws.%-]+$/)) || "cover");
  st.setProperty("--user-bg-repeat", (bg && ok(bg.repeat, /^[ws-]+$/)) || "no-repeat");
  st.setProperty("--user-bg-position", (bg && ok(bg.position, /^[ws.%-]+$/)) || "center");
}

$("#themeSel").onchange = async (e) => {
  await store.set("fgr:themeMode", e.target.value);
  applyTheme();
};
if (hasChrome && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes["fgr:theme"]) applyTheme();
  });
}

// ---------------------------------------------------------------- settings menu
// "Review this game" prompt on chess.com after a game ends (on by default), and where
// reviews open from chess.com (over the page by default).
(async () => {
  const box = $("#autoPopup");
  box.checked = (await store.get("fgr:autoPopup")) !== false;
  box.onchange = () => store.set("fgr:autoPopup", box.checked);
  const mode = $("#openMode");
  mode.value = (await store.get("fgr:openMode")) || "overlay";
  mode.onchange = () => store.set("fgr:openMode", mode.value);
})();
const settingsBtn = $("#settingsBtn");
const settingsPop = $("#settingsPop");
function setSettingsOpen(open) {
  settingsPop.hidden = !open;
  settingsBtn.setAttribute("aria-expanded", String(open));
}
settingsBtn.onclick = (e) => {
  e.stopPropagation();
  setSettingsOpen(settingsPop.hidden);
};
document.addEventListener("click", (e) => {
  if (!settingsPop.hidden && !e.target.closest(".menu")) setSettingsOpen(false);
});

// ---------------------------------------------------------------- embedded in chess.com
// When shown over chess.com (in a frame), Esc closes the overlay.
const EMBEDDED = window.top !== window;
document.body.classList.toggle("embedded", EMBEDDED);
function closeEmbedded() {
  window.parent.postMessage({ type: "fgr-close" }, "https://www.chess.com");
}

async function boot() {
  applyTheme();
  S.depth = (await store.get("fgr:depth")) || 16;
  $("#depth").value = String(S.depth);
  const params = new URLSearchParams(location.search);
  let payload = null;
  const key = location.hash.slice(1);
  if (key && hasChrome && chrome.storage.session) {
    payload = (await chrome.storage.session.get(key))[key] || null;
  }
  if (!payload && params.get("pgn")) payload = { pgn: params.get("pgn") };
  if (!payload && params.get("url")) payload = { url: params.get("url") };
  if (!payload || (!payload.url && !payload.pgn)) {
    showLoader();
    return;
  }
  board.render({ fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" });
  try {
    const game = await loadFromPayload(payload);
    startReview(game);
  } catch (e) {
    showLoader(e.message || String(e));
  }
}

boot();
