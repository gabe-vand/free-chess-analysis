// Experiment 3: the paired performance model with the size of "form" pinned by the ratings.
//
// Latent model (Elo's): player performs at R + f, f ~ N(0, sigma^2), better performance wins.
// sigma comes from how well pre-game ratings alone predict results (probit: P = Phi(dR / (sqrt2 sigma))).
// Move-quality index per player x (direction from a probit of the result on the two players'
// feature deviations from what is typical for that matchup), modelled as x = c f + e with
// corr(e_A, e_B) = rho. The single free scale c is fitted by maximum likelihood of the results:
//    P(A wins) = Phi( (dR + h + E[d | u]) / sd(d | u) ),  u = x_A - x_B,  d = f_A - f_B.
// Game rating = R + E[f | x_A, x_B]; its spread can never exceed sigma.
//
//   node tools/elo/exp-latent.mjs [--feat base] [--pre exact|recon]
import fs from "fs";
import path from "path";
import { load, TCS, BANDS, errStats, sgn, probit, Phi, logLoss, ridge, HERE } from "./lab.mjs";

const FEATS = {
  base: ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy"],
  accOnly: ["acc"],
  accAcpl: ["acc", "logAcpl"],
};
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const NAMES = FEATS[arg("feat", "base")];
const PRE = arg("pre", "recon");

const data = load();
const { pairs } = data;
if (PRE === "exact") {
  const pre = new Map();
  const file = path.join(HERE, "data/pre-ratings.jsonl");
  for (const l of fs.readFileSync(file, "utf8").split("\n")) if (l) { const x = JSON.parse(l); pre.set(x.id + x.c, x.pre); }
  let hit = 0;
  for (const p of pairs) {
    for (const [r, o] of [[p.w, p.b], [p.b, p.w]]) {
      const v = pre.get(r.id + r.c);
      if (v != null) { r.Rpre = v; hit++; }
    }
    p.w.oppPre = p.b.Rpre; p.b.oppPre = p.w.Rpre;
  }
  console.log(`exact pre-game ratings for ${hit} of ${2 * pairs.length} players\n`);
}

export function fitLatent(train, names) {
  const rows = train.flatMap((p) => [p.w, p.b]);
  const basis = (r) => { const z = (r.Rpre - 1500) / 1000, o = (r.oppPre - 1500) / 1000; return [z, z * z, o, o * o, z * o]; };
  const typ = names.map((n) => ridge(rows.map(basis), rows.map((r) => r.f[n])));
  const dev = (r) => { const b = basis(r); return names.map((n, j) => r.f[n] - b.reduce((s, v, i) => s + typ[j][i + 1] * v, typ[j][0])); };
  const D = rows.map(dev);
  const sd = names.map((_, j) => Math.sqrt(D.reduce((s, z) => s + z[j] ** 2, 0) / D.length) || 1);
  const zs = (r) => dev(r).map((v, j) => v / sd[j]);
  const X = train.map((p) => { const a = zs(p.w), b = zs(p.b); return [(p.w.Rpre - p.b.Rpre) / 400, 1, ...a.map((v, j) => v - b[j])]; });
  const pc = probit(X, train.map((p) => p.s), { ridgeL: 1e-4 });
  const beta = pc.slice(2);
  const x = (r) => zs(r).reduce((s, v, j) => s + beta[j] * v, 0);

  // sigma from ratings alone (with a white-advantage term).
  const R0 = probit(train.map((p) => [(p.w.Rpre - p.b.Rpre) / 400, 1]), train.map((p) => p.s));
  const S = 400 / R0[0], hR = R0[1] * S; // S = sqrt(2) sigma; hR = white advantage in rating points
  const sigma2 = (S * S) / 2;

  const xs = train.map((p) => [x(p.w), x(p.b)]);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const Vu = mean(xs.map(([a, b]) => (a - b) ** 2)) - mean(xs.map(([a, b]) => a - b)) ** 2;
  const Vs = mean(xs.map(([a, b]) => (a + b) ** 2)) - mean(xs.map(([a, b]) => a + b)) ** 2;
  const mu = mean(xs.map(([a, b]) => a - b)); // white's typical edge in x (first-move advantage)
  const cMax = Math.sqrt(Vu / (2 * sigma2));
  const prob = (p, c, h) => {
    const u = x(p.w) - x(p.b) - mu;
    const gain = (2 * c * sigma2) / Vu;
    const sdp = Math.sqrt(Math.max(1e-6, 2 * sigma2 - gain * 2 * c * sigma2));
    return Phi((p.w.Rpre - p.b.Rpre + h + gain * u) / sdp);
  };
  // Maximum likelihood for c (fraction of cMax) and white edge h.
  const ys = train.map((p) => p.s);
  let best = { ll: Infinity };
  for (let fr = 0.02; fr < 0.9995; fr += 0.01) {
    for (let h = -40; h <= 40; h += 4) {
      const ll = logLoss(train.map((p) => prob(p, fr * cMax, h)), ys);
      if (ll < best.ll) best = { ll, fr, h };
    }
  }
  for (let fr = Math.max(0.001, best.fr - 0.01); fr < Math.min(0.99999, best.fr + 0.01); fr += 0.0005) {
    const ll = logLoss(train.map((p) => prob(p, fr * cMax, best.h)), ys);
    if (ll < best.ll) best = { ...best, ll, fr };
  }
  const c = best.fr * cMax;
  // Posterior: f_A = (m + d) / 2 with m = f_A + f_B, d = f_A - f_B (independent given the model).
  const gU = (2 * c * sigma2) / Vu, gS = (2 * c * sigma2) / Vs;
  const fA = (xA, xB) => (gS * (xA + xB - 0) + gU * (xA - xB)) / 2;
  const model = { names, typ, sd, beta, sigma: Math.sqrt(sigma2), S, hR, Vu, Vs, mu, cMax, c, frac: best.fr, h: best.h, gU, gS, x, prob: (p) => prob(p, c, best.h) };
  // Own / opponent weights on x for the shipped formula: f_A = a * x_A + b * x_B (+ white edge correction)
  model.own = (gS + gU) / 2; model.opp = (gS - gU) / 2;
  model.fOf = (r, o, isWhite) => { const xa = x(r) - (isWhite ? mu / 2 : -mu / 2), xb = x(o) - (isWhite ? -mu / 2 : mu / 2); return fA(xa, xb); };
  return model;
}

function evaluate(label, est, test) {
  const lines = [];
  for (const tc of ["all", ...TCS]) {
    const P = tc === "all" ? test : test.filter((p) => p.tc === tc);
    const D = P.filter((p) => p.s !== 0.5);
    if (!D.length) continue;
    const win = D.filter((p) => (est.get(p.w) > est.get(p.b)) === (p.s === 1)).length / D.length;
    const rs = P.flatMap((p) => [p.w, p.b]);
    const e = errStats(rs.map((r) => est.get(r)), rs.map((r) => r.Rpre));
    lines.push(`${tc}: winner ${(100 * win).toFixed(1)}%  SD vs rating ${e.sd.toFixed(0)}  bias ${sgn(e.mean)}  90% within ±${e.p90.toFixed(0)}`);
  }
  const rs = test.flatMap((p) => [p.w, p.b]);
  const bands = BANDS.map(([lo, hi, nm]) => { const b = rs.filter((r) => r.Rpre >= lo && r.Rpre < hi); if (!b.length) return ""; const e = errStats(b.map((r) => est.get(r)), b.map((r) => r.Rpre)); return `${nm} ${sgn(e.mean)}/${e.sd.toFixed(0)}`; });
  console.log(`${label}\n  ${lines.join("\n  ")}\n  band bias/SD: ${bands.join("  ")}`);
}

if (process.argv[1].endsWith("exp-latent.mjs")) {
  console.log(`features: ${NAMES.join(", ")}; pre-game ratings: ${PRE}\n`);
  for (const tc of TCS) {
    const tr = pairs.filter((p) => !p.test && p.tc === tc), te = pairs.filter((p) => p.test && p.tc === tc);
    const m = fitLatent(tr, NAMES);
    const ys = te.map((p) => p.s);
    const pr = te.map(m.prob);
    const R0 = probit(tr.map((p) => [(p.w.Rpre - p.b.Rpre) / 400, 1]), tr.map((p) => p.s));
    const pr0 = te.map((p) => Phi(((p.w.Rpre - p.b.Rpre) / 400) * R0[0] + R0[1]));
    console.log(`${tc}: form SD sigma ${m.sigma.toFixed(0)} (S ${m.S.toFixed(0)}), white edge ${m.hR.toFixed(0)} pts; c at ${(100 * m.frac).toFixed(1)}% of max; weights own ${m.own.toFixed(1)} opp ${m.opp.toFixed(1)} per x unit`);
    console.log(`  test log-loss: ratings ${logLoss(pr0, ys).toFixed(4)}  model ${logLoss(pr, ys).toFixed(4)}`);
    // Reliability: predicted vs observed white score in 5 bins.
    const bins = [0, 0.1, 0.3, 0.7, 0.9, 1.0001].slice(0, -1).map((lo, i, a) => [lo, [0.1, 0.3, 0.7, 0.9, 1.0001][i]]);
    console.log(`  calibration (pred -> observed, n): ${bins.map(([lo, hi]) => { const idx = pr.map((v, i) => i).filter((i) => pr[i] >= lo && pr[i] < hi); if (!idx.length) return ""; return `${(idx.reduce((s, i) => s + pr[i], 0) / idx.length).toFixed(2)}->${(idx.reduce((s, i) => s + ys[i], 0) / idx.length).toFixed(2)} (${idx.length})`; }).join("  ")}`);
    const est = new Map();
    for (const p of te) { est.set(p.w, p.w.Rpre + m.fOf(p.w, p.b, true)); est.set(p.b, p.b.Rpre + m.fOf(p.b, p.w, false)); }
    evaluate(`  game rating`, est, te);
  }
}
