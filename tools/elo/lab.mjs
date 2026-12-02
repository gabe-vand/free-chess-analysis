// Shared loading and maths for the game-rating / accuracy experiments (tools/elo/exp-*.mjs).
// Reads data/cache.json (node tools/elo/build-cache.mjs).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ratingFeatures, timeClassOf } from "../../src/core/rating.js";
import { gameAccuracy, averageCpLoss, winProb, estimateRating } from "../../src/core/classify.js";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TCS = ["bullet", "blitz", "rapid"];
export const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export const isTest = (id) => hash(id) % 5 === 0; // same split as fit.mjs

/** Evaluations as the extension's accuracy code reads them. */
export function evalObjects(g) {
  return g.evals.map(([cp, mate]) => {
    if (mate === 0) return { mate: 0, wp: g.result === "1-0" ? 1 : g.result === "0-1" ? 0 : 0.5 };
    const e = { cp, mate };
    e.wp = winProb(e);
    return e;
  });
}

/** Every player-game: features, accuracy, ratings, result. Games with both players usable are paired. */
export function load({ accuracy = gameAccuracy } = {}) {
  const games = JSON.parse(fs.readFileSync(path.join(HERE, "data/cache.json"), "utf8"));
  const rows = [];
  const pairs = [];
  for (const g of games) {
    const evals = evalObjects(g);
    const results = g.moves.map((m) => ({ cls: m[1], loss: m[2] }));
    const plies = g.moves.map((m) => ({ color: m[0] }));
    const acc = accuracy(plies, evals, results, g);
    const acpl = averageCpLoss(plies, evals, results);
    const d = { accuracy: acc, acpl: { w: acpl.w, b: acpl.b }, moves: g.moves };
    const score = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result];
    const pair = {};
    for (const c of ["w", "b"]) {
      const f = ratingFeatures(d, c);
      if (!f) continue;
      const o = c === "w" ? "b" : "w";
      const r = {
        id: g.id, c, tc: g.tc, tcs: g.tcs, test: isTest(g.id),
        R: g[c], Rpre: g[c + "Pre"], opp: g[o], oppPre: g[o + "Pre"],
        s: score == null ? null : c === "w" ? score : 1 - score,
        f, acc: acc[c], acpl: acpl[c],
        old: estimateRating(acc[c], acpl[c], acpl.moves[c]),
        game: g,
      };
      rows.push(r);
      pair[c] = r;
    }
    if (pair.w && pair.b) pairs.push({ id: g.id, tc: g.tc, test: pair.w.test, w: pair.w, b: pair.b, s: pair.w.s });
  }
  return { games, rows, pairs };
}

// ---------------------------------------------------------------- linear algebra
export function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Ridge least squares on rows of x (arrays) -> y; returns coef incl. intercept first. lambda on non-intercept. */
export function ridge(X, y, lambda = 0) {
  const p = X[0].length + 1;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  X.forEach((x, k) => {
    const v = [1, ...x];
    for (let i = 0; i < p; i++) {
      b[i] += v[i] * y[k];
      for (let j = 0; j < p; j++) A[i][j] += v[i] * v[j];
    }
  });
  for (let i = 1; i < p; i++) A[i][i] += lambda * X.length;
  return solve(A, b);
}
export const dot = (coef, x) => coef[0] + x.reduce((s, v, i) => s + coef[i + 1] * v, 0);

// ---------------------------------------------------------------- probability
export function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
export const Phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2));
export const phi = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
export const eloExpected = (diff) => 1 / (1 + 10 ** (-diff / 400));

/**
 * Probit regression without intercept: P(y=1) = Phi(X b). y may be 0, 0.5, 1 (draws count half each way).
 * Newton's method with a small ridge for stability.
 */
export function probit(X, y, { ridgeL = 1e-6, iters = 50 } = {}) {
  const p = X[0].length;
  let b = new Array(p).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(p).fill(0);
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    X.forEach((x, k) => {
      const eta = x.reduce((s, v, i) => s + v * b[i], 0);
      const P = Math.min(1 - 1e-12, Math.max(1e-12, Phi(eta)));
      const d = phi(eta);
      const yk = y[k];
      // log-lik = y log P + (1-y) log(1-P)
      const g1 = d * (yk / P - (1 - yk) / (1 - P));
      // expected-information weight
      const wgt = (d * d) / (P * (1 - P));
      for (let i = 0; i < p; i++) {
        g[i] += g1 * x[i];
        for (let j = 0; j < p; j++) H[i][j] += wgt * x[i] * x[j];
      }
    });
    for (let i = 0; i < p; i++) { H[i][i] += ridgeL * X.length; g[i] -= ridgeL * X.length * b[i]; }
    const step = solve(H, g);
    b = b.map((v, i) => v + step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return b;
}
export function logLoss(ps, ys) {
  let L = 0;
  ps.forEach((p, i) => {
    const q = Math.min(1 - 1e-9, Math.max(1e-9, p));
    L -= ys[i] * Math.log(q) + (1 - ys[i]) * Math.log(1 - q);
  });
  return L / ps.length;
}

// ---------------------------------------------------------------- reporting
export const BANDS = [[0, 800, "<800"], [800, 1200, "800-1199"], [1200, 1600, "1200-1599"], [1600, 2000, "1600-1999"], [2000, 2400, "2000-2399"], [2400, 9999, "2400+"]];
export function errStats(est, real) {
  const e = est.map((v, i) => v - real[i]);
  const n = e.length;
  const mean = e.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(e.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  const rmse = Math.sqrt(e.reduce((s, x) => s + x * x, 0) / n);
  const a = e.map(Math.abs).sort((x, y) => x - y);
  return { n, mean, sd, rmse, mae: a.reduce((s, x) => s + x, 0) / n, p90: a[Math.floor(0.9 * n)] };
}
export const sgn = (x) => (x >= 0 ? "+" : "") + x.toFixed(0);
export const clamp = (y) => Math.max(100, Math.min(3300, y));
