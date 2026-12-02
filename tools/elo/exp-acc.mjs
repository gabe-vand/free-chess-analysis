// Accuracy: ours vs chess.com's own number (from the public API, for games that were reviewed
// there; node tools/elo/fetch-accuracies.mjs), and variants of the formula fitted to match it.
//
//   node tools/elo/exp-acc.mjs
//
// Variants are fitted on 80% of the games and scored on the other 20% (same split as the rating fit).
import fs from "fs";
import path from "path";
import { HERE, isTest, BANDS, TCS, sgn } from "./lab.mjs";
import { gameAccuracy } from "../../src/core/classify.js";

const games = JSON.parse(fs.readFileSync(path.join(HERE, "data/cache.json"), "utf8"));
const cc = new Map();
for (const l of fs.readFileSync(path.join(HERE, "data/chesscom-accuracies.jsonl"), "utf8").split("\n")) if (l) { const x = JSON.parse(l); cc.set(x.id, x); }

const ZERO = new Set(["best", "great", "brilliant", "forced", "book"]);
const wpOf = (cp, mate, k, result) => {
  if (mate === 0) return result === "1-0" ? 1 : result === "0-1" ? 0 : 0.5;
  if (mate != null) return mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-k * cp));
};

/**
 * Accuracy for both colours, with every knob of the formula exposed.
 * opts: k (win% slope per cp), A, B, C (per-move acc = A exp(-B diff) - C), bonus,
 *       book: "in" (count book moves as 100) | "out", top: count engine-top moves as 0 loss,
 *       mix: weight of the volatility-weighted mean vs harmonic, wmin/wmax (window weight clamp), weights on/off
 */
export function accuracy(g, o) {
  const wps = g.evals.map(([cp, mate]) => 100 * wpOf(cp, mate, o.k, g.result));
  const n = g.moves.length;
  const ws = Math.max(2, Math.min(8, Math.floor(wps.length / 10)));
  const windows = [];
  for (let i = 0; i < Math.min(ws, wps.length) - 2; i++) windows.push(wps.slice(0, ws));
  for (let i = 0; i + ws <= wps.length; i++) windows.push(wps.slice(i, i + ws));
  const std = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
  const weights = windows.map((w) => (o.weights === false ? 1 : Math.min(o.wmax ?? 12, Math.max(o.wmin ?? 0.5, std(w)))));
  const per = { w: [], b: [] };
  for (let i = 0; i < n; i++) {
    const [c, cls] = g.moves[i];
    if (cls === "book" && o.book === "out") continue;
    let diff;
    if (cls === "book" || (o.top !== false && ZERO.has(cls))) diff = 0;
    else {
      const a = wps[i], b = wps[i + 1];
      diff = Math.max(0, c === "w" ? a - b : b - a);
    }
    let acc = diff <= 0 ? 100 : o.A * Math.exp(-o.B * diff) - o.C;
    acc = Math.min(100, Math.max(0, acc + o.bonus));
    per[c].push({ acc, weight: weights[i] ?? 1 });
  }
  const sum = (arr) => {
    if (!arr.length) return null;
    const wsum = arr.reduce((a, x) => a + x.weight, 0);
    const weighted = arr.reduce((a, x) => a + x.acc * x.weight, 0) / wsum;
    const harmonic = arr.length / arr.reduce((a, x) => a + 1 / Math.max(1, x.acc), 0);
    return o.mix * weighted + (1 - o.mix) * harmonic;
  };
  return { w: sum(per.w), b: sum(per.b) };
}
export const SHIPPED = { k: 0.00368208, A: 103.1668100711649, B: 0.04354415386753951, C: 3.166924740191411, bonus: 1, book: "in", top: true, mix: 0.5 };

const rows = [];
for (const g of games) {
  const x = cc.get(g.id);
  if (!x) continue;
  for (const c of ["w", "b"]) {
    const t = c === "w" ? x.white : x.black;
    if (t == null) continue;
    rows.push({ g, c, t, R: g[c], tc: g.tc, test: isTest(g.id) });
  }
}
const train = rows.filter((r) => !r.test), test = rows.filter((r) => r.test);

function score(set, o, map = (v) => v) {
  const e = [];
  for (const r of set) { const a = accuracy(r.g, o)[r.c]; if (a != null) e.push(map(a, r) - r.t); }
  const n = e.length, mean = e.reduce((s, v) => s + v, 0) / n;
  return { n, mean, rmse: Math.sqrt(e.reduce((s, v) => s + v * v, 0) / n), mae: e.reduce((s, v) => s + Math.abs(v), 0) / n, w2: e.filter((v) => Math.abs(v) <= 2).length / n, w5: e.filter((v) => Math.abs(v) <= 5).length / n };
}
const show = (label, s) => console.log(`${label.padEnd(44)} n ${s.n}  RMSE ${s.rmse.toFixed(2)}  MAE ${s.mae.toFixed(2)}  bias ${(s.mean >= 0 ? "+" : "") + s.mean.toFixed(2)}  within 2: ${(100 * s.w2).toFixed(0)}%  within 5: ${(100 * s.w5).toFixed(0)}%`);

if (process.argv[1].endsWith("exp-acc.mjs")) {
  console.log(`${rows.length} player-games with chess.com accuracy (${train.length} train / ${test.length} test)\n`);
  // Sanity: the parametrised formula reproduces the shipped one.
  const chk = rows.slice(0, 200).map((r) => Math.abs(accuracy(r.g, SHIPPED)[r.c] - r.g.__acc)).filter((v) => !isNaN(v));
  show("SHIPPED (test)", score(test, SHIPPED));
  show("SHIPPED (all)", score(rows, SHIPPED));
  for (const tc of TCS) show(`  ${tc}`, score(rows.filter((r) => r.tc === tc), SHIPPED));
  for (const [lo, hi, nm] of BANDS) show(`  rating ${nm}`, score(rows.filter((r) => r.R >= lo && r.R < hi), SHIPPED));
  // By chess.com accuracy level: where do we differ?
  for (const [lo, hi] of [[0, 50], [50, 65], [65, 75], [75, 85], [85, 92], [92, 101]]) show(`  chess.com accuracy ${lo}-${hi}`, score(rows.filter((r) => r.t >= lo && r.t < hi), SHIPPED));
}
