// Fit the game-rating model and measure it on held-out games.
//
//   node tools/elo/fit.mjs [--write] [--no-extra]
//
// Data: data/cache.json (build-cache.mjs) and, if present, data/extra-cache.json; exact pre-game
// ratings from data/pre-ratings.jsonl where available (fetch-pre-ratings.mjs), else the reported
// post-game rating with the game's own Elo change undone (K = 16).
//
// "Game rating" = the level a player performed at in this game, in rating points.
//
// Model (Elo's own): a player performs at R + f, f ~ N(0, sigma^2) independently per game, and the
// better performance wins. sigma is what pre-game ratings alone imply (probit of results on the
// rating gap). Per player we observe a move-quality signal x: the player's features minus what is
// typical for the matchup (own and opponent rating), weighted by a probit of the result on the two
// players' differences. x = c f + e, with the two players' noise e correlated (rho: a game that is
// easy or hard for one side tends to be so for both). c is fitted by maximum likelihood of the
// results; rho and the noise size by the variances of x. The game rating is R + E[f | x_A, x_B],
// a fixed linear formula in the two players' signals; its spread can never exceed sigma.
//
// Without ratings, a ridge regression from the features to rating is used (pulled to the middle).
//
// 20% of games (by game id) are held out and never used for fitting; the report is on them.
// With --write: src/core/rating-model.js and tools/elo/REPORT.md (aggregate numbers only).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ratingFeatures } from "../../src/core/rating.js";
import { gameAccuracy, averageCpLoss, estimateRating } from "../../src/core/classify.js";
import { evalObjects, isTest, probit, Phi, phi, logLoss, ridge, BANDS, TCS } from "./lab.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WRITE = process.argv.includes("--write");
const USE_EXTRA = !process.argv.includes("--no-extra");
const PRE_K = 16;

// ---------------------------------------------------------------- data
const files = ["data/cache.json", ...(USE_EXTRA ? ["data/extra-cache.json"] : [])].filter((f) => fs.existsSync(path.join(HERE, f)));
const games = files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(HERE, f), "utf8")));
const exactPre = new Map();
if (fs.existsSync(path.join(HERE, "data/pre-ratings.jsonl"))) {
  for (const l of fs.readFileSync(path.join(HERE, "data/pre-ratings.jsonl"), "utf8").split("\n")) if (l) { const x = JSON.parse(l); exactPre.set(x.id + x.c, x.pre); }
}
const pairs = [];
let nExact = 0, nRows = 0;
for (const g of games) {
  const s = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result];
  if (s == null || !TCS.includes(g.tc)) continue;
  const evals = evalObjects(g);
  const results = g.moves.map((m) => ({ cls: m[1], loss: m[2] }));
  const plies = g.moves.map((m) => ({ color: m[0] }));
  const acc = gameAccuracy(plies, evals, results);
  const acpl = averageCpLoss(plies, evals, results);
  const d = { accuracy: acc, acpl: { w: acpl.w, b: acpl.b }, moves: g.moves };
  const e = 1 / (1 + 10 ** ((g.b - g.w) / 400));
  const recon = { w: g.w - PRE_K * (s - e), b: g.b + PRE_K * (s - e) };
  const pre = {};
  for (const c of ["w", "b"]) {
    const x = exactPre.get(g.id + c);
    pre[c] = x != null ? x : recon[c];
    if (x != null) nExact++;
  }
  const rows = {};
  for (const c of ["w", "b"]) {
    const f = ratingFeatures(d, c);
    if (!f) continue;
    nRows++;
    rows[c] = { id: g.id, c, R: pre[c], opp: pre[c === "w" ? "b" : "w"], post: g[c], f, old: estimateRating(acc[c], acpl[c], acpl.moves[c]) };
  }
  pairs.push({ id: g.id, tc: g.tc, test: isTest(g.id), s, w: rows.w, b: rows.b, extra: !!g.extra });
}
console.log(`${games.length} games (${files.join(" + ")}), ${nRows} player-games; exact pre-game ratings for ${nExact}, the rest reconstructed (K=${PRE_K})`);

// ---------------------------------------------------------------- the paired model
const FEATURE_SETS = {
  accuracy: ["acc"],
  "accuracy + ACPL": ["acc", "logAcpl"],
  "move quality": ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy"],
};
// Same clamp as rating.js: the typical curves are only trusted over the ratings they were fitted on.
const zOf = (r) => (Math.max(250, Math.min(2900, r)) - 1500) / 1000;
const basis = (R, O) => { const z = zOf(R), o = zOf(O); return [z, z * z, o, o * o, z * o]; };

function fitPair(train, names, sigmaFixed = null) {
  const rows = train.flatMap((p) => [p.w, p.b]);
  const typ = names.map((n) => ridge(rows.map((r) => basis(r.R, r.opp)), rows.map((r) => r.f[n])));
  const dev = (r) => { const b = basis(r.R, r.opp); return names.map((n, j) => r.f[n] - b.reduce((s, v, i) => s + typ[j][i + 1] * v, typ[j][0])); };
  const D = rows.map(dev);
  const sd = names.map((_, j) => Math.sqrt(D.reduce((s, z) => s + z[j] ** 2, 0) / D.length) || 1);
  const zs = (r) => dev(r).map((v, j) => v / sd[j]);
  const pc = probit(train.map((p) => { const a = zs(p.w), b = zs(p.b); return [(p.w.R - p.b.R) / 400, 1, ...a.map((v, j) => v - b[j])]; }), train.map((p) => p.s), { ridgeL: 1e-4 });
  const beta = pc.slice(2);
  const x = (r) => zs(r).reduce((s, v, j) => s + beta[j] * v, 0);
  // Form size from the ratings alone.
  const r0 = probit(train.map((p) => [(p.w.R - p.b.R) / 400, 1]), train.map((p) => p.s));
  const S = 400 / r0[0], sigma2 = sigmaFixed ? sigmaFixed ** 2 : (S * S) / 2;
  const X = train.map((p) => [x(p.w), x(p.b)]);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const mu = mean(X.map(([a, b]) => a - b));
  const Vu = mean(X.map(([a, b]) => (a - b - mu) ** 2));
  const Vs = mean(X.map(([a, b]) => (a + b) ** 2)) - mean(X.map(([a, b]) => a + b)) ** 2;
  const cMax = Math.sqrt(Vu / (2 * sigma2));
  const prob = (p, c, h) => {
    const gain = (2 * c * sigma2) / Vu;
    const sdp = Math.sqrt(Math.max(1e-6, 2 * sigma2 - gain * 2 * c * sigma2));
    return Phi((p.w.R - p.b.R + h + gain * (x(p.w) - x(p.b) - mu)) / sdp);
  };
  const ys = train.map((p) => p.s);
  let best = { ll: Infinity };
  for (let fr = 0.02; fr < 0.995; fr += 0.01) for (let h = -40; h <= 40; h += 4) {
    const ll = logLoss(train.map((p) => prob(p, fr * cMax, h)), ys);
    if (ll < best.ll) best = { ll, fr, h };
  }
  for (let fr = Math.max(0.001, best.fr - 0.01); fr < Math.min(0.9999, best.fr + 0.01); fr += 0.0005) {
    const ll = logLoss(train.map((p) => prob(p, fr * cMax, best.h)), ys);
    if (ll < best.ll) best = { ...best, ll, fr };
  }
  const c = best.fr * cMax;
  const gU = (2 * c * sigma2) / Vu, gS = (2 * c * sigma2) / Vs;
  const Vx = (Vu + Vs) / 4; // Var(x) of one player
  const model = {
    names, typ, sd, beta, mu, own: (gS + gU) / 2, opp: (gS - gU) / 2, solo: (c * sigma2) / Vx,
    sigma: Math.sqrt(sigma2), c, frac: best.fr, h: best.h, Vu, Vs, x,
  };
  model.perf = (r, o, isWhite) => {
    const edge = isWhite ? mu / 2 : -mu / 2;
    return o ? model.own * (x(r) - edge) + model.opp * (x(o) + edge) : model.solo * (x(r) - edge);
  };
  model.prob = (p) => prob(p, c, best.h);
  return model;
}

// Feature set by 5-fold cross-validated log-likelihood of the results (within the training games).
function chooseFeatures(train, sig) {
  let best = null;
  const scores = [];
  for (const [name, names] of Object.entries(FEATURE_SETS)) {
    let ll = 0;
    for (let f = 0; f < 5; f++) {
      const tr = train.filter((_, i) => i % 5 !== f), va = train.filter((_, i) => i % 5 === f);
      const m = fitPair(tr, names, sig);
      ll += logLoss(va.map(m.prob), va.map((p) => p.s)) * va.length;
    }
    ll /= train.length;
    scores.push(`${name} ${ll.toFixed(4)}`);
    // A bigger feature set has to earn its place: keep the simpler one unless clearly better.
    if (!best || ll < best.ll - 0.002) best = { name, names, ll };
  }
  best.scores = scores.join(", ");
  return best;
}

// ---------------------------------------------------------------- moves-only fallback
const REG_FEATURES = ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy", "book", "logMoves"];
function fitRegression(rows) {
  const X = rows.map((r) => REG_FEATURES.map((n) => r.f[n]));
  const mean = REG_FEATURES.map((_, j) => X.reduce((s, x) => s + x[j], 0) / X.length);
  const std = REG_FEATURES.map((_, j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - mean[j]) ** 2, 0) / X.length) || 1);
  const Z = (r) => REG_FEATURES.map((n, j) => (r.f[n] - mean[j]) / std[j]);
  let best = null;
  for (const lambda of [0.0001, 0.001, 0.01, 0.1, 1]) {
    let se = 0;
    for (let f = 0; f < 5; f++) {
      const tr = rows.filter((_, i) => i % 5 !== f), va = rows.filter((_, i) => i % 5 === f);
      const co = ridge(tr.map(Z), tr.map((r) => r.R), lambda);
      se += va.reduce((s, r) => s + (Z(r).reduce((y, v, j) => y + co[j + 1] * v, co[0]) - r.R) ** 2, 0);
    }
    if (!best || se < best.se) best = { lambda, se };
  }
  const co = ridge(rows.map(Z), rows.map((r) => r.R), best.lambda);
  return { features: REG_FEATURES, mean, std, coef: co.slice(1), intercept: co[0], lambda: best.lambda, predict: (r) => Z(r).reduce((y, v, j) => y + co[j + 1] * v, co[0]) };
}

// ---------------------------------------------------------------- fit + held-out report
const stats = (pairs_) => {
  const e = pairs_.map(([est, real]) => est - real), n = e.length;
  const mean = e.reduce((s, v) => s + v, 0) / n;
  const a = e.map(Math.abs).sort((x, y) => x - y);
  return { n, mean, sd: Math.sqrt(e.reduce((s, v) => s + (v - mean) ** 2, 0) / n), rmse: Math.sqrt(e.reduce((s, v) => s + v * v, 0) / n), mae: a.reduce((s, v) => s + v, 0) / n, p90: a[Math.floor(0.9 * n)] };
};
// ---------------------------------------------------------------- form size (sigma)
// --sigma tc|pooled: measure sigma from the training games where BOTH players' pre-game ratings
// are exact (per time class, or pooled over them). Default: each time class's training games
// with the K-reconstructed pre-game ratings.
// --large-gap also adds data/sigma-games.jsonl (fetch-sigma-games.mjs). Not used by default: that
// sample was selected on the opponent's post-game rating (which contains the result) and comes
// from a different population: favourites score ~80% there whatever the gap (150 or 900 points),
// which no single sigma fits, while in the analysed games sigma is ~265 at every gap size.
const SIGMA_MODE = (() => { const i = process.argv.indexOf("--sigma"); return i > 0 ? process.argv[i + 1] : null; })();
let SIGMA = null;
if (SIGMA_MODE) {
  const file = path.join(HERE, "data/sigma-games.jsonl");
  const ids = new Set(games.map((g) => g.id)); // never the analysed games (incl. held-out ones)
  const extraS = process.argv.includes("--large-gap") && fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).filter((x) => !ids.has(x.id))
    : [];
  const own = pairs.filter((p) => !p.test && p.w && p.b && exactPre.has(p.id + "w") && exactPre.has(p.id + "b")).map((p) => ({ tc: p.tc, a: p.w.R, b: p.b.R, s: p.s }));
  const est = (rows) => { const c = probit(rows.map((r) => [(r.a - r.b) / 400, 1]), rows.map((r) => r.s)); return 400 / c[0] / Math.SQRT2; };
  const all = [...own, ...extraS];
  SIGMA = {};
  for (const tc of TCS) SIGMA[tc] = SIGMA_MODE === "pooled" ? est(all) : est(all.filter((r) => r.tc === tc));
  console.log(`sigma (${SIGMA_MODE}) from ${own.length} exact training games + ${extraS.length} large-gap games: ${TCS.map((tc) => `${tc} ${SIGMA[tc].toFixed(0)}`).join(", ")}`);
}

const models = {}, report = [];
for (const tc of TCS) {
  const all = pairs.filter((p) => p.tc === tc);
  const train = all.filter((p) => !p.test && p.w && p.b), test = all.filter((p) => p.test && p.w && p.b);
  const sig = SIGMA ? SIGMA[tc] : null;
  const fs_ = chooseFeatures(train, sig);
  const m = fitPair(train, fs_.names, sig);
  const reg = fitRegression(all.filter((p) => !p.test).flatMap((p) => [p.w, p.b].filter(Boolean)));
  const est = (r, o, white) => r.R + m.perf(r, o, white);
  const G = new Map();
  for (const p of test) { G.set(p.w, est(p.w, p.b, true)); G.set(p.b, est(p.b, p.w, false)); }
  const decided = test.filter((p) => p.s !== 0.5);
  const win = (f) => (100 * decided.filter((p) => (f(p.w) - f(p.b) > 0) === (p.s === 1)).length) / decided.length;
  const r0 = probit(train.map((p) => [(p.w.R - p.b.R) / 400, 1]), train.map((p) => p.s));
  const llR = logLoss(test.map((p) => Phi(((p.w.R - p.b.R) / 400) * r0[0] + r0[1])), test.map((p) => p.s));
  const llM = logLoss(test.map(m.prob), test.map((p) => p.s));
  const rows = test.flatMap((p) => [p.w, p.b]);
  const gr = stats(rows.map((r) => [G.get(r), r.R]));
  const fb = stats(rows.map((r) => [reg.predict(r), r.R]));
  const old = stats(rows.filter((r) => r.old != null).map((r) => [r.old, r.R]));
  const bands = BANDS.map(([lo, hi, label]) => {
    const b = rows.filter((r) => r.R >= lo && r.R < hi);
    return { label, gr: stats(b.map((r) => [G.get(r), r.R])), fb: stats(b.map((r) => [reg.predict(r), r.R])) };
  });
  // Calibration of the model's win probabilities.
  const cal = [[0, 0.1], [0.1, 0.3], [0.3, 0.7], [0.7, 0.9], [0.9, 1.01]].map(([lo, hi]) => {
    const s = test.map((p) => [m.prob(p), p.s]).filter(([q]) => q >= lo && q < hi);
    return { lo, hi, n: s.length, pred: s.reduce((a, [q]) => a + q, 0) / s.length, obs: s.reduce((a, [, y]) => a + y, 0) / s.length };
  });
  const r = { tc, train: train.length, test: test.length, features: fs_.name, m, winR: win((x) => x.R), winG: win((x) => G.get(x)), winOld: win((x) => x.old ?? 0), llR, llM, gr, fb, old, bands, cal };
  report.push(r);
  models[tc] = {
    features: reg.features, mean: reg.mean.map((v) => +v.toPrecision(6)), std: reg.std.map((v) => +v.toPrecision(6)), coef: reg.coef.map((v) => +v.toPrecision(6)), intercept: +reg.intercept.toFixed(2),
    pair: {
      names: m.names, typ: m.typ.map((t) => t.map((v) => +v.toPrecision(6))), sd: m.sd.map((v) => +v.toPrecision(6)), beta: m.beta.map((v) => +v.toPrecision(6)),
      mu: +m.mu.toPrecision(6), own: +m.own.toFixed(2), opp: +m.opp.toFixed(2), solo: +m.solo.toFixed(2), sigma: Math.round(m.sigma),
    },
  };
  console.log(`\n${tc.toUpperCase()}: ${train.length} train / ${test.length} test games; features "${fs_.name}" (CV log-loss: ${fs_.scores})`);
  console.log(`  form SD (sigma) ${m.sigma.toFixed(0)}; moves explain ${(100 * m.frac).toFixed(0)}% of the maximum; formula: own ${m.own.toFixed(1)} x_own ${m.opp >= 0 ? "+" : "-"} ${Math.abs(m.opp).toFixed(1)} x_opp`);
  console.log(`  results (log-loss): ratings ${llR.toFixed(4)} -> model ${llM.toFixed(4)};  winner gets the higher number: ratings ${r.winR.toFixed(1)}%, game ratings ${r.winG.toFixed(1)}%, old formula ${r.winOld.toFixed(1)}%`);
  console.log(`  game rating - rating: mean ${gr.mean.toFixed(0)}, SD ${gr.sd.toFixed(0)}, 90% within ±${gr.p90.toFixed(0)}  |  moves-only: RMSE ${fb.rmse.toFixed(0)} (old formula ${old.rmse.toFixed(0)})`);
  console.log(`  calibration: ${cal.map((c) => `${c.pred.toFixed(2)}->${c.obs.toFixed(2)} (${c.n})`).join("  ")}`);
  for (const b of bands) console.log(`    ${b.label.padEnd(10)} n ${String(b.gr.n).padStart(4)}  game rating: mean ${b.gr.mean >= 0 ? "+" : ""}${b.gr.mean.toFixed(0)} SD ${b.gr.sd.toFixed(0)}  |  moves-only: bias ${b.fb.mean >= 0 ? "+" : ""}${b.fb.mean.toFixed(0)} RMSE ${b.fb.rmse.toFixed(0)}`);
}

if (WRITE) {
  const out = { generated: new Date().toISOString().slice(0, 10), engineDepth: 16, preK: PRE_K, trainedOn: report.reduce((s, r) => s + r.train, 0), fallback: "blitz", models };
  fs.writeFileSync(
    path.join(HERE, "..", "..", "src", "core", "rating-model.js"),
    `// Generated by tools/elo/fit.mjs. Do not edit by hand; re-run the fit instead.\n` +
      `// Per time class: "pair" is the game-rating model used when both ratings are known (see rating.js);\n` +
      `// features/mean/std/coef/intercept are the moves-only regression used without ratings.\n` +
      `// Trained on ${out.trainedOn} rated chess.com games analysed at depth 16. See tools/elo/REPORT.md.\n` +
      `export default ${JSON.stringify(out, null, 2)};\n`
  );
  const f0 = (v) => v.toFixed(0), f1 = (v) => v.toFixed(1), sg = (v) => (v >= 0 ? "+" : "") + v.toFixed(0);
  const md = [
    "# Game rating: calibration report",
    "",
    `Generated ${out.generated} by \`tools/elo/fit.mjs\`: rated chess.com games sampled evenly across rating bands and time controls, analysed by this extension at depth 16. 20% of games (by game id) were held out; every number below is measured on them. Ratings are the ones going into each game (exact where the player's previous game was found, otherwise the reported post-game rating with the game's own change undone).`,
    "",
    "## What the number means",
    "",
    "Elo's model: in any one game a player performs at their rating plus some form, and the better performance wins. The game rating is the best estimate of that performance from the moves of both players. Each player's move quality is measured against what is typical for the matchup, the two players are compared (which cancels out how hard the game was), and the size of the swing is fitted so the estimates explain real results. It can never stray further from the rating than real game-to-game form does.",
    "",
    "| Time control | Test games | Form SD (from ratings) | Winner gets the higher number: ratings alone | game ratings | old formula | Results log-loss: ratings | model |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.map((r) => `| ${r.tc} | ${r.test} | ${f0(r.m.sigma)} | ${f1(r.winR)}% | ${f1(r.winG)}% | ${f1(r.winOld)}% | ${r.llR.toFixed(3)} | ${r.llM.toFixed(3)} |`),
    "",
    "Win probabilities from the model are calibrated (predicted → observed share of points for White):",
    "",
    ...report.map((r) => `- ${r.tc}: ${r.cal.map((c) => `${c.pred.toFixed(2)} → ${c.obs.toFixed(2)} (n ${c.n})`).join(", ")}`),
    "",
    "## Game rating vs the player's rating, by rating band",
    "",
    ...report.flatMap((r) => [
      `### ${r.tc}`,
      "",
      "| Rating | Players | Game rating − rating: mean | SD | Moves-only estimate: bias | RMSE |",
      "| --- | ---: | ---: | ---: | ---: | ---: |",
      ...r.bands.map((b) => `| ${b.label} | ${b.gr.n} | ${sg(b.gr.mean)} | ${f0(b.gr.sd)} | ${sg(b.fb.mean)} | ${f0(b.fb.rmse)} |`),
      "",
    ]),
    "## Without ratings",
    "",
    "| Time control | Moves-only RMSE | Old hand-made formula RMSE |",
    "| --- | ---: | ---: |",
    ...report.map((r) => `| ${r.tc} | ${f0(r.fb.rmse)} | ${f0(r.old.rmse)} |`),
    "",
    "From the moves alone the estimate is pulled towards the middle; a single game cannot tell a 1300 from a 1700 reliably. That is why the rating-based model is used whenever both ratings are known.",
  ].join("\n");
  fs.writeFileSync(path.join(HERE, "REPORT.md"), md + "\n");
  console.log("\nWrote src/core/rating-model.js and tools/elo/REPORT.md");
}
