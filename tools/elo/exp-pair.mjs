// Experiment 2: game rating as the expected Elo "performance" of each player, from a model of
// both players of a game together.
//
// Elo's own model: in each game a player performs at P = rating + f, f ~ N(0, sigma^2), and the
// better performance wins. We observe, per player, a move-quality signal x (a weighted sum of
// the player's features, measured against what is typical at their rating):
//     x = c * f + e,   e ~ N(0, nu^2), corr(e_A, e_B) = rho   (shared difficulty of the game)
// The weights come from a probit of the result on the two players' feature differences; sigma,
// c, nu, rho are then pinned down by that probit and the variances of x (closed form below).
// Game rating = rating + E[f | x_A, x_B]: the best estimate of the level each side played at.
//
//   node tools/elo/exp-pair.mjs [--feat set]
import { load, TCS, BANDS, errStats, sgn, probit, Phi, logLoss, ridge, solve } from "./lab.mjs";

const FEATS = {
  base: ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy"],
  basePlus: ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy", "totalLoss", "maxLoss"],
  accOnly: ["acc"],
  accAcpl: ["acc", "logAcpl"],
};
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const SET = arg("feat", "base");
const NAMES = FEATS[SET];

const { rows, pairs } = load();
for (const r of rows) {
  const mine = r.game.moves.filter((m) => m[0] === r.c && m[1] !== "book" && m[1] !== "forced");
  r.f.totalLoss = mine.reduce((s, m) => s + m[2], 0);
  r.f.maxLoss = mine.reduce((s, m) => Math.max(s, m[2]), 0);
}

const MATCHUP = !process.argv.includes("--own-only");
export function fitPairModel(trainPairs, names, { matchup = MATCHUP } = {}) {
  const trainRows = trainPairs.flatMap((p) => [p.w, p.b]);
  // Typical value of each feature for this matchup: quadratic in own z = (rating - 1500) / 1000
  // and, with matchup, the opponent's z too (a stronger opponent lowers your accuracy).
  const basis = (r) => { const z = (r.Rpre - 1500) / 1000, o = (r.oppPre - 1500) / 1000; return matchup ? [z, z * z, o, o * o, z * o] : [z, z * z]; };
  const typ = names.map((n) => ridge(trainRows.map(basis), trainRows.map((r) => r.f[n])));
  const zOf = (r) => { const b = basis(r); return names.map((n, j) => r.f[n] - b.reduce((s, v, i) => s + typ[j][i + 1] * v, typ[j][0])); };
  // Standardise deviations so the probit's ridge is fair.
  const Z = trainRows.map(zOf);
  const sd = names.map((_, j) => Math.sqrt(Z.reduce((s, z) => s + z[j] ** 2, 0) / Z.length) || 1);
  const zs = (r) => zOf(r).map((v, j) => v / sd[j]);
  // Probit: P(white scores) = Phi(a * dR/400 + k0 + b . (zW - zB))
  const X = trainPairs.map((p) => { const a = zs(p.w), b = zs(p.b); return [(p.w.Rpre - p.b.Rpre) / 400, 1, ...a.map((v, j) => v - b[j])]; });
  const coef = probit(X, trainPairs.map((p) => p.s), { ridgeL: 1e-4 });
  const aR = coef[0] / 400, k0 = coef[1], beta = coef.slice(2);
  const x = (r) => zs(r).reduce((s, v, j) => s + beta[j] * v, 0);
  // Moments of x.
  const xs = trainPairs.map((p) => [x(p.w), x(p.b)]);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const varU = mean(xs.map(([a, b]) => (a - b) ** 2)) - mean(xs.map(([a, b]) => a - b)) ** 2;
  const varS = mean(xs.map(([a, b]) => (a + b) ** 2)) - mean(xs.map(([a, b]) => a + b)) ** 2;
  // Probit slope on u = x_A - x_B is 1 by construction.
  const K = varU / (1 + varU);
  const T = 1 / (aR * aR * (1 - K)); // = 2 sigma^2
  const sigma2 = T / 2;
  const c = K * aR; // since b_u = 1
  const nu2p = (varS - 2 * c * c * sigma2) / 2; // nu^2 (1 + rho)
  const nu2m = (varU - 2 * c * c * sigma2) / 2; // nu^2 (1 - rho)
  const nu2 = (nu2p + nu2m) / 2, rho = (nu2p - nu2m) / (nu2p + nu2m);
  // E[f_A | x_A, x_B] = [c sigma^2, 0] Sx^{-1} x
  const s11 = c * c * sigma2 + nu2, s12 = rho * nu2, det = s11 * s11 - s12 * s12;
  const gA = (c * sigma2 * s11) / det, gB = -(c * sigma2 * s12) / det;
  const post = (xA, xB) => gA * xA + gB * xB;
  const postSD = Math.sqrt(sigma2 - c * sigma2 * gA); // posterior SD of f_A
  return { names, typ, sd, beta, aR, k0, K, sigma: Math.sqrt(sigma2), c, nu: Math.sqrt(nu2), rho, gA, gB, x, post, postSD, varU, varS };
}

function report(label, m, testPairs) {
  const est = new Map();
  for (const p of testPairs) {
    const xw = m.x(p.w), xb = m.x(p.b);
    est.set(p.w, p.w.Rpre + m.post(xw, xb));
    est.set(p.b, p.b.Rpre + m.post(xb, xw));
  }
  const E = (r) => est.get(r);
  const lines = [];
  for (const tc of ["all", ...TCS]) {
    const P = tc === "all" ? testPairs : testPairs.filter((p) => p.tc === tc);
    const D = P.filter((p) => p.s !== 0.5);
    if (!D.length) continue;
    const win = D.filter((p) => (E(p.w) > E(p.b)) === (p.s === 1)).length / D.length;
    const rs = P.flatMap((p) => [p.w, p.b]);
    const e = errStats(rs.map(E), rs.map((r) => r.Rpre));
    lines.push(`${tc}: winner ${(100 * win).toFixed(1)}%  SD vs rating ${e.sd.toFixed(0)}  bias ${sgn(e.mean)}  90% within ±${e.p90.toFixed(0)}`);
  }
  const rs = testPairs.flatMap((p) => [p.w, p.b]);
  const bands = BANDS.map(([lo, hi, nm]) => { const b = rs.filter((r) => r.Rpre >= lo && r.Rpre < hi); if (!b.length) return ""; const e = errStats(b.map(E), b.map((r) => r.Rpre)); return `${nm} ${sgn(e.mean)}/${e.sd.toFixed(0)}`; });
  console.log(`${label}\n  ${lines.join("\n  ")}\n  band bias/SD: ${bands.join("  ")}`);
  return est;
}

if (process.argv[1].endsWith("exp-pair.mjs")) {
  console.log(`features: ${SET} = ${NAMES.join(", ")}\n`);
  const all = new Map();
  for (const tc of TCS) {
    const tr = pairs.filter((p) => !p.test && p.tc === tc);
    const te = pairs.filter((p) => p.test && p.tc === tc);
    const m = fitPairModel(tr, NAMES);
    console.log(`${tc}: sigma ${m.sigma.toFixed(0)}  K ${m.K.toFixed(3)}  c ${m.c.toFixed(4)}  nu ${m.nu.toFixed(3)}  rho ${m.rho.toFixed(3)}  weights own ${m.gA.toFixed(0)} opp ${m.gB.toFixed(0)}  posterior SD ${m.postSD.toFixed(0)}`);
    console.log(`  consistency: rating-only S implied by model ${(Math.sqrt(1 + m.varU) / m.aR).toFixed(0)} vs measured ${(400 / probit(tr.filter((p) => p.s !== 0.5).map((p) => [(p.w.Rpre - p.b.Rpre) / 400]), tr.filter((p) => p.s !== 0.5).map((p) => p.s))[0]).toFixed(0)}`);
    console.log(`  probit weights: ${NAMES.map((n, j) => `${n} ${m.beta[j].toFixed(2)}`).join(", ")}`);
    // Calibration on test: predicted P(white scores) from ratings + x, vs results.
    const ys = te.map((p) => p.s);
    const pr = te.map((p) => Phi(m.aR * (p.w.Rpre - p.b.Rpre) + m.k0 + m.x(p.w) - m.x(p.b)));
    const pr0 = te.map((p) => Phi(m.aR * Math.sqrt(1 - m.K) * (p.w.Rpre - p.b.Rpre)));
    console.log(`  test log-loss: ratings only ${logLoss(pr0, ys).toFixed(4)}  ratings + moves ${logLoss(pr, ys).toFixed(4)}`);
    for (const [k, v] of report(`  game rating (${tc})`, m, te)) all.set(k, v);
  }
}
