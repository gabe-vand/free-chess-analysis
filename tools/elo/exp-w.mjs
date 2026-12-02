// Experiment 1: the shipped anchored game rating at different adjustment sizes w, vs baselines.
// Held-out games only (the shipped regression was fitted on the other 80%).
import MODEL from "../../src/core/rating-model.js";
import { predictWith } from "../../src/core/rating.js";
import { load, TCS, BANDS, errStats, sgn, probit, Phi, logLoss } from "./lab.mjs";

const { rows, pairs } = load();
const dev = (r) => {
  const m = MODEL.models[r.tc];
  const q = m.typical, z = (r.Rpre - 1500) / 1000;
  const slope = Math.max(0.05, (q[1] + 2 * q[2] * z) / 1000);
  return (predictWith(m, r.f) - (q[0] + q[1] * z + q[2] * z * z)) / slope;
};
for (const r of rows) r.dev = dev(r);

// Ratings-only: how big is "form"? P(win) = Phi(dR / S), S = sqrt(2) * sigma.
const trainP = pairs.filter((p) => !p.test && p.s !== 0.5);
const [inv] = probit(trainP.map((p) => [(p.w.Rpre - p.b.Rpre) / 400]), trainP.map((p) => p.s));
console.log(`ratings-only probit: S = ${(400 / inv).toFixed(0)} rating points -> per-player form SD ~ ${(400 / inv / Math.SQRT2).toFixed(0)}\n`);

const test = pairs.filter((p) => p.test);
const decided = test.filter((p) => p.s !== 0.5);
function evaluate(name, est) {
  const lines = [];
  for (const tc of ["all", ...TCS]) {
    const P = tc === "all" ? decided : decided.filter((p) => p.tc === tc);
    const rs = (tc === "all" ? test : test.filter((p) => p.tc === tc)).flatMap((p) => [p.w, p.b]);
    const win = P.filter((p) => (est(p.w) - est(p.b) > 0) === (p.s === 1) || est(p.w) === est(p.b)).length / P.length;
    const e = errStats(rs.map(est), rs.map((r) => r.Rpre));
    lines.push(`${tc}: winner ${(100 * win).toFixed(1)}%, SD vs rating ${e.sd.toFixed(0)}, bias ${sgn(e.mean)}`);
  }
  const rs = test.flatMap((p) => [p.w, p.b]);
  const bands = BANDS.map(([lo, hi, nm]) => { const b = rs.filter((r) => r.Rpre >= lo && r.Rpre < hi); const e = errStats(b.map(est), b.map((r) => r.Rpre)); return `${nm} ${sgn(e.mean)}/${e.sd.toFixed(0)}`; });
  console.log(`${name}\n  ${lines.join("\n  ")}\n  band bias/SD: ${bands.join("  ")}`);
}
evaluate("pre-game rating (w = 0)", (r) => r.Rpre);
evaluate("old hand formula", (r) => r.old);
for (const w of [0.25, 0.5, 0.75, 1, 1.5, 2, 3]) evaluate(`anchored w = ${w}`, (r) => r.Rpre + w * r.dev);
evaluate("anchored, shipped w per tc", (r) => r.Rpre + MODEL.models[r.tc].w * r.dev);
