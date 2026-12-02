// How big is per-game "form" (sigma)? From how well pre-game ratings alone predict results
// (probit P = Phi((dR + h) / S), sigma = S / sqrt 2), with exact pre-game ratings where known.
// Bootstrap (resampling games) for the uncertainty.
import fs from "fs";
import path from "path";
import { load, TCS, probit, HERE } from "./lab.mjs";
const { pairs } = load();
const pre = new Map();
for (const l of fs.readFileSync(path.join(HERE, "data/pre-ratings.jsonl"), "utf8").split("\n")) if (l) { const x = JSON.parse(l); pre.set(x.id + x.c, x.pre); }
for (const p of pairs) for (const r of [p.w, p.b]) { const v = pre.get(r.id + r.c); if (v != null) r.Rpre = v; }
const fit = (P) => { const c = probit(P.map((p) => [(p.w.Rpre - p.b.Rpre) / 400, 1]), P.map((p) => p.s)); return 400 / c[0] / Math.SQRT2; };
for (const tc of TCS) {
  for (const exactOnly of [false, true]) {
    const P = pairs.filter((p) => p.tc === tc && (!exactOnly || (pre.has(p.id + "w") && pre.has(p.id + "b"))));
    const xs = [];
    for (let b = 0; b < 100; b++) xs.push(fit(P.map(() => P[Math.floor(Math.random() * P.length)])));
    xs.sort((a, b) => a - b);
    const dR = Math.sqrt(P.reduce((s, p) => s + (p.w.Rpre - p.b.Rpre) ** 2, 0) / P.length);
    console.log(`${tc.padEnd(7)} ${exactOnly ? "both exact" : "all       "} n ${P.length}  sigma ${fit(P).toFixed(0)}  95% CI ${xs[2].toFixed(0)}-${xs[97].toFixed(0)}  (rating gaps: SD ${dR.toFixed(0)})`);
  }
}
// Pooled over time classes (they are not distinguishable from each other above).
for (const exactOnly of [false, true]) {
  const P = pairs.filter((p) => !exactOnly || (pre.has(p.id + "w") && pre.has(p.id + "b")));
  const xs = [];
  for (let b = 0; b < 100; b++) xs.push(fit(P.map(() => P[Math.floor(Math.random() * P.length)])));
  xs.sort((a, b) => a - b);
  console.log(`pooled  ${exactOnly ? "both exact" : "all       "} n ${P.length}  sigma ${fit(P).toFixed(0)}  95% CI ${xs[2].toFixed(0)}-${xs[97].toFixed(0)}`);
}
