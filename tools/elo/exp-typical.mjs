// Experiment 4: the other meaning of "you played like an X": the rating whose TYPICAL game looks
// like this one (no pull towards your own rating). Quality index -> the rating at which that index
// is the median. Fitted per time class on the training split, scored on the test split.
//
//   node tools/elo/exp-typical.mjs
import { load, TCS, BANDS, errStats, sgn, ridge } from "./lab.mjs";

const { rows, pairs } = load();
const INDEXES = {
  accuracy: (r) => r.f.acc,
  // multi-feature: least-squares projection of the features onto rating (direction only)
};
const NAMES = ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy"];

function fitInverse(train, index) {
  // Median index at each rating, on a 50-point grid, smoothed by a +-150 window; then forced monotone.
  const grid = [];
  for (let R = 100; R <= 3300; R += 50) {
    const near = train.filter((r) => Math.abs(r.Rpre - R) <= 150).map(index).sort((a, b) => a - b);
    if (near.length >= 30) grid.push([R, near[near.length >> 1]]);
  }
  for (let i = 1; i < grid.length; i++) grid[i][1] = Math.max(grid[i][1], grid[i - 1][1]);
  return (q) => {
    if (q <= grid[0][1]) return grid[0][0];
    for (let i = 1; i < grid.length; i++) {
      if (q <= grid[i][1]) {
        const [R0, q0] = grid[i - 1], [R1, q1] = grid[i];
        return q1 === q0 ? R0 : R0 + ((q - q0) / (q1 - q0)) * (R1 - R0);
      }
    }
    return grid[grid.length - 1][0];
  };
}

for (const name of ["accuracy", "multi-feature"]) {
  console.log(`\n== index: ${name}`);
  for (const tc of TCS) {
    const tr = rows.filter((r) => !r.test && r.tc === tc);
    let index = INDEXES[name];
    if (!index) {
      const coef = ridge(tr.map((r) => NAMES.map((n) => r.f[n])), tr.map((r) => r.Rpre), 0.001);
      index = (r) => coef[0] + NAMES.reduce((s, n, j) => s + coef[j + 1] * r.f[n], 0);
    }
    const inv = fitInverse(tr, index);
    const te = pairs.filter((p) => p.test && p.tc === tc);
    const est = (r) => inv(index(r));
    const D = te.filter((p) => p.s !== 0.5);
    const win = D.filter((p) => (est(p.w) > est(p.b)) === (p.s === 1)).length / D.length;
    const rs = te.flatMap((p) => [p.w, p.b]);
    const e = errStats(rs.map(est), rs.map((r) => r.Rpre));
    const med = (b) => { const d = b.map((r) => est(r) - r.Rpre).sort((x, y) => x - y); return d[d.length >> 1]; };
    console.log(`${tc}: winner ${(100 * win).toFixed(1)}%  SD vs rating ${e.sd.toFixed(0)}  RMSE ${e.rmse.toFixed(0)}  90% within ±${e.p90.toFixed(0)}`);
    console.log(`  band median gap / SD: ${BANDS.map(([lo, hi, nm]) => { const b = rs.filter((r) => r.Rpre >= lo && r.Rpre < hi); const s = errStats(b.map(est), b.map((r) => r.Rpre)); return `${nm} ${sgn(med(b))}/${s.sd.toFixed(0)}`; }).join("  ")}`);
  }
}
