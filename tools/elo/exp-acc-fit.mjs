// Fit the accuracy formula's knobs to chess.com's accuracy (train split), score on the test split.
import { accuracy, SHIPPED } from "./exp-acc.mjs";
import fs from "fs";
import path from "path";
import { HERE, isTest, BANDS, TCS } from "./lab.mjs";

const games = JSON.parse(fs.readFileSync(path.join(HERE, "data/cache.json"), "utf8"));
const cc = new Map();
for (const l of fs.readFileSync(path.join(HERE, "data/chesscom-accuracies.jsonl"), "utf8").split("\n")) if (l) { const x = JSON.parse(l); cc.set(x.id, x); }
const rows = [];
for (const g of games) {
  const x = cc.get(g.id);
  if (!x) continue;
  for (const c of ["w", "b"]) { const t = c === "w" ? x.white : x.black; if (t != null) rows.push({ g, c, t, R: g[c], tc: g.tc, test: isTest(g.id) }); }
}
const train = rows.filter((r) => !r.test), test = rows.filter((r) => r.test);
const err = (set, o) => {
  // Accuracy for each game is computed once per game for both colours.
  const cache = new Map();
  let se = 0, ae = 0, m = 0, n = 0, w5 = 0;
  for (const r of set) {
    if (!cache.has(r.g)) cache.set(r.g, accuracy(r.g, o));
    const a = cache.get(r.g)[r.c];
    if (a == null) continue;
    const e = a - r.t;
    se += e * e; ae += Math.abs(e); m += e; n++; if (Math.abs(e) <= 5) w5++;
  }
  return { rmse: Math.sqrt(se / n), mae: ae / n, bias: m / n, w5: w5 / n, n };
};
const fmt = (s) => `RMSE ${s.rmse.toFixed(2)}  MAE ${s.mae.toFixed(2)}  bias ${(s.bias >= 0 ? "+" : "") + s.bias.toFixed(2)}  within 5: ${(100 * s.w5).toFixed(0)}%`;

const GRID = {
  k: [0.0055, 0.007, 0.008, 0.0025, 0.003, 0.00335, 0.00368208, 0.004, 0.0045, 0.005, 0.006],
  B: [0.07, 0.09, 0.1, 0.03, 0.035, 0.04, 0.04354415386753951, 0.048, 0.055, 0.065, 0.08],
  C: [0, 1.5, 3.166924740191411, 5, 8],
  bonus: [-2, -1, 0, 1, 2, 3],
  mix: [0, 0.25, 0.4, 0.5, 0.6, 0.75, 1],
  book: ["in", "out"],
  top: [true, false],
  wmax: [3, 4, 6, 8, 10, 12, 20, 40],
  wmin: [0.1, 0.5, 1, 2, 3, 4, 6],
  weights: [true, false],
};
let o = process.argv.includes('--resume') ? JSON.parse(fs.readFileSync(path.join(HERE, 'data/acc-fit.json'),'utf8')) : { ...SHIPPED };
if (!process.argv.includes('--resume')) o.A = 100 + o.C;
let best = err(train, o).rmse;
console.log(`start (shipped) train ${fmt(err(train, o))}`);
for (let pass = 0; pass < 4; pass++) {
  let moved = false;
  for (const [key, vals] of Object.entries(GRID)) {
    for (const v of vals) {
      const cand = { ...o, [key]: v };
      cand.A = 100 + cand.C;
      const e = err(train, cand).rmse;
      if (e < best - 1e-4) { best = e; o = cand; moved = true; }
    }
  }
  console.log(`pass ${pass + 1}: train RMSE ${best.toFixed(3)}  ${JSON.stringify(o)}`);
  if (!moved) break;
}
// Fine-tune the continuous knobs.
for (let it = 0; it < 3; it++) {
  for (const key of ["k", "B", "C", "bonus", "mix"]) {
    for (const f of [0.8, 0.9, 0.95, 1.05, 1.1, 1.25]) {
      const cand = { ...o, [key]: key === "bonus" || key === "C" ? o[key] + (f - 1) * 4 : o[key] * f };
      if (key === "mix" && (cand.mix < 0 || cand.mix > 1)) continue;
      cand.A = 100 + cand.C;
      const e = err(train, cand).rmse;
      if (e < best - 1e-4) { best = e; o = cand; }
    }
  }
}
console.log(`\nfitted: ${JSON.stringify(o)}`);
console.log(`\nTEST  shipped: ${fmt(err(test, { ...SHIPPED, A: SHIPPED.A }))}`);
console.log(`TEST  fitted:  ${fmt(err(test, o))}`);
for (const tc of TCS) console.log(`  ${tc.padEnd(7)} shipped ${fmt(err(rows.filter((r) => r.test && r.tc === tc), SHIPPED))}  |  fitted ${fmt(err(rows.filter((r) => r.test && r.tc === tc), o))}`);
for (const [lo, hi] of [[0, 65], [65, 80], [80, 90], [90, 101]]) {
  const s = rows.filter((r) => r.test && r.t >= lo && r.t < hi);
  console.log(`  chess.com ${lo}-${hi}: shipped ${fmt(err(s, SHIPPED))}  |  fitted ${fmt(err(s, o))}`);
}
fs.writeFileSync(path.join(HERE, "data/acc-fit.json"), JSON.stringify(o));

// Residuals of the fitted formula on test: anything systematic left?
const res = test.map((r) => ({ r, e: accuracy(r.g, o)[r.c] - r.t })).filter((x) => !isNaN(x.e));
const corr = (xs, ys) => { const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n; let sxy = 0, sxx = 0, syy = 0; xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; }); return sxy / Math.sqrt(sxx * syy); };
console.log(`\nresidual correlation with rating ${corr(res.map((x) => x.r.R), res.map((x) => x.e)).toFixed(3)}, with game length ${corr(res.map((x) => x.r.g.moves.length), res.map((x) => x.e)).toFixed(3)}, with chess.com accuracy ${corr(res.map((x) => x.r.t), res.map((x) => x.e)).toFixed(3)}`);
for (const [lo, hi, nm] of BANDS) { const b = res.filter((x) => x.r.R >= lo && x.r.R < hi); console.log(`  ${nm.padEnd(10)} n ${b.length}  bias ${(b.reduce((s, x) => s + x.e, 0) / b.length).toFixed(2)}  RMSE ${Math.sqrt(b.reduce((s, x) => s + x.e * x.e, 0) / b.length).toFixed(2)}`); }
