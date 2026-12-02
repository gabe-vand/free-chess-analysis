// Accuracy formula fitted to chess.com's numbers with Nelder-Mead (continuous knobs, several
// starts) for every combination of the discrete choices; choice made by 5-fold cross-validation
// on the training split; the test split is scored once at the end.
//
//   node tools/elo/exp-acc-nm.mjs [--extra]   (--extra: also use the extra reviewed games)
import fs from "fs";
import path from "path";
import { accuracy, SHIPPED } from "./exp-acc.mjs";
import { HERE, isTest, hash } from "./lab.mjs";

const EXTRA = process.argv.includes("--extra");
function rowsFrom(cacheFile, accFile, tag) {
  if (!fs.existsSync(path.join(HERE, cacheFile)) || !fs.existsSync(path.join(HERE, accFile))) return [];
  const games = JSON.parse(fs.readFileSync(path.join(HERE, cacheFile), "utf8"));
  const cc = new Map();
  for (const l of fs.readFileSync(path.join(HERE, accFile), "utf8").split("\n")) if (l) { const x = JSON.parse(l); cc.set(x.id, x); }
  const out = [];
  for (const g of games) {
    const x = cc.get(g.id);
    if (!x) continue;
    for (const c of ["w", "b"]) { const t = c === "w" ? x.white : x.black; if (t != null) out.push({ g, c, t, R: g[c], tc: g.tc, test: isTest(g.id), fold: hash(g.id + "f") % 5, tag }); }
  }
  return out;
}
const rows = [...rowsFrom("data/cache.json", "data/chesscom-accuracies.jsonl", "main"), ...(EXTRA ? rowsFrom("data/extra-cache.json", "data/extra-accuracies.jsonl", "extra") : [])];
const train = rows.filter((r) => !r.test), test = rows.filter((r) => r.test);
console.log(`${rows.length} player-games (${train.length} train, ${test.length} test)${EXTRA ? " incl. extra games" : ""}`);

const KEYS = ["k", "B", "C", "bonus", "mix", "wmin", "wmax"];
const toOpts = (v, disc) => {
  const o = { ...disc };
  KEYS.forEach((k, i) => (o[k] = v[i]));
  o.k = Math.max(0.0005, o.k); o.B = Math.max(0.001, o.B); o.mix = Math.min(1, Math.max(0, o.mix));
  o.wmin = Math.max(0.01, o.wmin); o.wmax = Math.max(o.wmin, o.wmax);
  o.A = 100 + o.C;
  return o;
};
const sse = (set, o) => {
  const cache = new Map();
  let s = 0, n = 0;
  for (const r of set) {
    if (!cache.has(r.g)) cache.set(r.g, accuracy(r.g, o));
    const a = cache.get(r.g)[r.c];
    if (a == null) continue;
    s += (a - r.t) ** 2; n++;
  }
  return s / n;
};
function nelderMead(f, x0, steps, iters = 250) {
  let simplex = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + steps[j] : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const n = x0.length, best = simplex[0], worst = simplex[n];
    const cen = x0.map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const at = (t) => cen.map((c, j) => c + t * (worst.x[j] - c));
    const r = { x: at(-1) }; r.f = f(r.x);
    if (r.f < best.f) { const e = { x: at(-2) }; e.f = f(e.x); simplex[n] = e.f < r.f ? e : r; }
    else if (r.f < simplex[n - 1].f) simplex[n] = r;
    else {
      const c = { x: at(0.5) }; c.f = f(c.x);
      if (c.f < worst.f) simplex[n] = c;
      else simplex = simplex.map((p, i) => (i === 0 ? p : { x: p.x.map((v, j) => best.x[j] + 0.5 * (v - best.x[j])) })).map((p) => ({ x: p.x, f: p.f ?? f(p.x) }));
    }
    if (Math.abs(simplex[n].f - simplex[0].f) < 1e-5 * (1 + simplex[0].f)) break;
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0];
}
const STARTS = [
  [0.00368208, 0.0435, 3.17, 1, 0.5, 0.5, 12],
  [0.0045, 0.07, -2, 2, 0.75, 2, 8],
  [0.0036, 0.1, -4, 3, 0.75, 2, 4],
  [0.003, 0.055, 0, 0, 0.6, 1, 20],
];
const STEPS = [0.0007, 0.015, 2, 1, 0.15, 0.7, 4];
const DISCRETE = [];
for (const top of [true, false]) for (const book of ["in", "out"]) for (const weights of [true, false]) DISCRETE.push({ top, book, weights });

function fitOn(set, disc) {
  let best = null;
  for (const s of STARTS) {
    const r = nelderMead((v) => sse(set, toOpts(v, disc)), s, STEPS);
    if (!best || r.f < best.f) best = r;
  }
  return toOpts(best.x, disc);
}
// 5-fold CV inside train for each discrete combination (fits are slow-ish: one start per fold for CV).
const results = [];
for (const disc of DISCRETE) {
  let cv = 0, n = 0;
  for (let f = 0; f < 5; f++) {
    const tr = train.filter((r) => r.fold !== f), va = train.filter((r) => r.fold === f);
    const r = nelderMead((v) => sse(tr, toOpts(v, disc)), STARTS[1], STEPS, 150);
    cv += sse(va, toOpts(r.x, disc)) * va.length; n += va.length;
  }
  results.push({ disc, cv: Math.sqrt(cv / n) });
  console.log(`  ${JSON.stringify(disc)}  CV RMSE ${Math.sqrt(cv / n).toFixed(3)}`);
}
results.sort((a, b) => a.cv - b.cv);
const chosen = fitOn(train, results[0].disc);
console.log(`\nchosen: ${JSON.stringify(chosen)}`);
const rm = (set, o) => Math.sqrt(sse(set, o));
console.log(`TEST RMSE  shipped ${rm(test, SHIPPED).toFixed(3)}  fitted ${rm(test, chosen).toFixed(3)}`);
for (const tag of ["main", "extra"]) { const t = test.filter((r) => r.tag === tag); if (t.length) console.log(`  ${tag} test (${t.length}): shipped ${rm(t, SHIPPED).toFixed(3)}  fitted ${rm(t, chosen).toFixed(3)}`); }
fs.writeFileSync(path.join(HERE, `data/acc-fit-nm${EXTRA ? "-extra" : ""}.json`), JSON.stringify(chosen));
