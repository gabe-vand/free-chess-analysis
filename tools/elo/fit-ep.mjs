// Fit "expected points" (a player's expected score from a position) from real chess.com results.
//
//   node tools/elo/fit-ep.mjs [--depth 16] [--write]
//
// chess.com classifies moves by expected points lost, where expected points "uses data science to
// determine a player's winning chances based on their rating and the engine evaluation". We fit
// the same kind of curve from our own analysed games: for positions from rated games, the final
// score of the side to move against the engine evaluation and the players' ratings.
//
// Candidates are compared on held-out games (split by game id) by log-loss and Brier score. The
// curve family is logistic in the evaluation, as Lichess's: score = 1 / (1 + exp(-k * pawns)),
// with the slope k allowed to depend on rating (stronger players convert advantages more reliably).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const DEPTH = +arg("depth", 16);
const WRITE = process.argv.includes("--write");
const SRC = path.join(HERE, "data", `analyzed-d${DEPTH}.jsonl`);

// ---------------------------------------------------------------- samples
// One sample per position (every other ply from move 5 on, to limit near-duplicates), in the
// side-to-move's point of view. Mate scores are left out (their expected score is ~certain).
const samples = [];
let games = 0;
for (const line of fs.readFileSync(SRC, "utf8").split("\n")) {
  if (!line) continue;
  const g = JSON.parse(line);
  const score = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result];
  if (score == null || !g.white || !g.black) continue;
  games++;
  const test = hash(g.id) % 5 === 0;
  for (let i = 8; i < g.evals.length - 1; i += 2) {
    const [cp, mate] = g.evals[i];
    if (mate != null || cp == null) continue;
    const whiteToMove = i % 2 === 0;
    const me = whiteToMove ? g.white : g.black;
    const opp = whiteToMove ? g.black : g.white;
    samples.push({
      x: Math.max(-15, Math.min(15, (whiteToMove ? cp : -cp) / 100)), // pawns, mover's POV
      y: whiteToMove ? score : 1 - score,
      z: (me - 1500) / 1000, // mover's rating, centred
      d: (me - opp) / 400, // rating edge over the opponent
      tc: g.timeClass,
      test,
    });
  }
}
function hash(s) {
  return [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
}
const train = samples.filter((s) => !s.test);
const test = samples.filter((s) => s.test);
console.log(`${games} games, ${samples.length} positions (${train.length} train / ${test.length} test)`);

// ---------------------------------------------------------------- models
const sig = (t) => 1 / (1 + Math.exp(-t));
const MODELS = {
  "Lichess curve (current)": { params: [], logit: (s) => 0.368208 * s.x },
  "one fitted slope": { params: [0.4], logit: (s, p) => p[0] * s.x },
  "slope by own rating": { params: [0.4, 0], logit: (s, p) => (p[0] + p[1] * s.z) * s.x },
  "slope by rating + rating edge": { params: [0.4, 0, 0], logit: (s, p) => (p[0] + p[1] * s.z) * s.x + p[2] * s.d },
};

/** Minimises log-loss with Newton steps (numerical Hessian is fine for <=3 parameters). */
function fit(model, data) {
  const p = model.params.slice();
  if (!p.length) return p;
  const loss = (q) => {
    let L = 0;
    for (const s of data) {
      const m = Math.min(1 - 1e-9, Math.max(1e-9, sig(model.logit(s, q))));
      L -= s.y * Math.log(m) + (1 - s.y) * Math.log(1 - m);
    }
    return L / data.length;
  };
  for (let it = 0; it < 40; it++) {
    const h = 1e-4;
    const base = loss(p);
    const g = p.map((_, i) => { const q = p.slice(); q[i] += h; return (loss(q) - base) / h; });
    const H = p.map((_, i) => p.map((_, j) => {
      const a = p.slice(); a[i] += h; a[j] += h;
      const b = p.slice(); b[i] += h;
      const c = p.slice(); c[j] += h;
      return (loss(a) - loss(b) - loss(c) + base) / (h * h);
    }));
    const step = solve(H, g);
    let t = 1;
    while (t > 1e-4 && loss(p.map((v, i) => v - t * step[i])) > base) t /= 2;
    for (let i = 0; i < p.length; i++) p[i] -= t * step[i];
    if (Math.max(...step.map(Math.abs)) * t < 1e-7) break;
  }
  return p;
}
function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c || !M[c][c]) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => (r[i] ? r[n] / r[i] : 0));
}
function score(model, p, data) {
  let L = 0, B = 0;
  for (const s of data) {
    const m = Math.min(1 - 1e-9, Math.max(1e-9, sig(model.logit(s, p))));
    L -= s.y * Math.log(m) + (1 - s.y) * Math.log(1 - m);
    B += (m - s.y) ** 2;
  }
  return { logloss: L / data.length, brier: B / data.length };
}

const fitted = {};
console.log("\nheld-out games (lower is better):");
for (const [name, model] of Object.entries(MODELS)) {
  const p = fit(model, train);
  fitted[name] = p;
  const s = score(model, p, test);
  console.log(`  ${name.padEnd(32)} log-loss ${s.logloss.toFixed(5)}  Brier ${s.brier.toFixed(5)}  params ${p.map((v) => v.toFixed(4)).join(", ") || "-"}`);
}

// Slope by rating band, fitted separately (no functional form imposed), to check the linear trend.
console.log("\nslope fitted separately per rating band of the mover (and per time class):");
const bands = [[0, 800], [800, 1200], [1200, 1600], [1600, 2000], [2000, 2400], [2400, 9999]];
const one = MODELS["one fitted slope"];
const row = (label, data) => {
  if (data.length < 500) return `${label}: too few`;
  return `${label} k=${fit(one, data)[0].toFixed(3)} (n=${data.length})`;
};
for (const [lo, hi] of bands) {
  const inBand = samples.filter((s) => s.z * 1000 + 1500 >= lo && s.z * 1000 + 1500 < hi);
  const byTc = ["bullet", "blitz", "rapid"].map((tc) => row(tc, inBand.filter((s) => s.tc === tc))).join("  ");
  console.log(`  ${(lo + "-" + (hi > 5000 ? "" : hi)).padEnd(10)} ${row("all", inBand)}   ${byTc}`);
}

// Calibration of the chosen model: predicted vs actual score by bucket, on held-out games.
const chosenName = "slope by own rating";
const chosen = MODELS[chosenName];
const pc = fitted[chosenName];
console.log(`\ncalibration of "${chosenName}" on held-out games (predicted vs actual mean score):`);
const cal = Array.from({ length: 10 }, () => ({ p: 0, y: 0, n: 0 }));
for (const s of test) {
  const m = sig(chosen.logit(s, pc));
  const b = Math.min(9, Math.floor(m * 10));
  cal[b].p += m; cal[b].y += s.y; cal[b].n++;
}
cal.forEach((c, i) => c.n && console.log(`  ${(i / 10).toFixed(1)}-${((i + 1) / 10).toFixed(1)}  predicted ${(c.p / c.n).toFixed(3)}  actual ${(c.y / c.n).toFixed(3)}  (n=${c.n})`));

if (WRITE) {
  const [a, b] = pc;
  const out = {
    generated: new Date().toISOString().slice(0, 10),
    engineDepth: DEPTH,
    games,
    positions: samples.length,
    // k (per pawn) = a + b * (rating - 1500) / 1000, clamped to [kMin, kMax]
    a: +a.toFixed(5),
    b: +b.toFixed(5),
    kMin: 0.2,
    kMax: 1.5,
  };
  fs.writeFileSync(
    path.join(HERE, "..", "..", "src", "core", "ep-model.js"),
    `// Generated by tools/elo/fit-ep.mjs from ${games} rated chess.com games (depth ${DEPTH}). Do not edit by hand.\n` +
      `// Expected points for the side to move = 1 / (1 + exp(-k * pawns)), k = a + b * (rating - 1500) / 1000.\n` +
      `export default ${JSON.stringify(out, null, 2)};\n`
  );
  console.log("\nWrote src/core/ep-model.js");
}
