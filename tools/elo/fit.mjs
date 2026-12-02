// Step 3 of rating calibration: fit the game-rating model and measure it honestly.
//
//   node tools/elo/fit.mjs [--depth 16] [--write]
//
// For each time class (bullet / blitz / rapid) we fit a ridge (L2-regularised linear)
// regression from per-player game features to the player's rating going into the game.
//   * 20% of games are held out as a test set and never touched during fitting.
//   * Feature set and ridge strength are chosen by 5-fold cross-validation on the rest.
//   * We report test-set error against the old hand-made formula.
// With --write, the chosen models are written to src/core/rating-model.js and a summary to
// tools/elo/REPORT.md (aggregate numbers only; no usernames or game ids).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ratingFeatures } from "../../src/core/rating.js";
import { estimateRating as oldFormula } from "../../src/core/classify.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const DEPTH = +arg("depth", 16);
const WRITE = process.argv.includes("--write");
const SRC = path.join(HERE, "data", `analyzed-d${DEPTH}.jsonl`);
const TIME_CLASSES = ["bullet", "blitz", "rapid"];

const FEATURE_SETS = {
  "accuracy + ACPL": ["acc", "logAcpl"],
  "accuracy curve + ACPL": ["acc", "acc2", "logAcpl"],
  "all features": ["acc", "acc2", "logAcpl", "blunder", "mistake", "miss", "inaccuracy", "top", "excellent", "meanLoss", "book", "logMoves"],
};
const LAMBDAS = [0.01, 0.1, 1, 3, 10, 30, 100, 300];

// ---------------------------------------------------------------- data
const rows = [];
for (const line of fs.readFileSync(SRC, "utf8").split("\n")) {
  if (!line) continue;
  const g = JSON.parse(line);
  if (!TIME_CLASSES.includes(g.timeClass)) continue;
  for (const color of ["w", "b"]) {
    const f = ratingFeatures(g, color);
    if (!f) continue;
    const judged = g.moves.filter((m) => m[0] === color && m[1] !== "book" && m[1] !== "forced").length;
    rows.push({
      id: g.id,
      tc: g.timeClass,
      y: color === "w" ? g.white : g.black,
      f,
      old: oldFormula(g.accuracy[color], g.acpl[color], judged),
    });
  }
}
// Deterministic split by game id, so both players of a game land on the same side.
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const isTest = (r) => hash(r.id) % 5 === 0;

// ---------------------------------------------------------------- ridge regression
function solve(A, b) {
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
function fitRidge(data, features, lambda) {
  const p = features.length;
  const X = data.map((r) => features.map((name) => r.f[name]));
  const mean = features.map((_, j) => X.reduce((s, x) => s + x[j], 0) / X.length);
  const std = features.map((_, j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - mean[j]) ** 2, 0) / X.length) || 1);
  const Z = X.map((x) => x.map((v, j) => (v - mean[j]) / std[j]));
  const ym = data.reduce((s, r) => s + r.y, 0) / data.length;
  const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => Z.reduce((s, z) => s + z[i] * z[j], 0) + (i === j ? lambda * data.length / 100 : 0)));
  const b = Array.from({ length: p }, (_, i) => Z.reduce((s, z, k) => s + z[i] * (data[k].y - ym), 0));
  return { features, mean, std, coef: solve(A, b), intercept: ym };
}
const predict = (m, r) => m.features.reduce((y, name, i) => y + m.coef[i] * ((r.f[name] - m.mean[i]) / m.std[i]), m.intercept);
const clampRound = (y) => Math.round(Math.max(100, Math.min(3300, y)) / 25) * 25;

function metrics(pairs) {
  const n = pairs.length;
  const err = pairs.map(([p, y]) => p - y);
  const mae = err.reduce((s, e) => s + Math.abs(e), 0) / n;
  const rmse = Math.sqrt(err.reduce((s, e) => s + e * e, 0) / n);
  const ym = pairs.reduce((s, [, y]) => s + y, 0) / n;
  const r2 = 1 - err.reduce((s, e) => s + e * e, 0) / pairs.reduce((s, [, y]) => s + (y - ym) ** 2, 0);
  const within = (d) => (100 * err.filter((e) => Math.abs(e) <= d).length) / n;
  return { n, mae, rmse, r2, w200: within(200), w400: within(400) };
}

function crossValidate(data, features, lambda, k = 5) {
  const pairs = [];
  for (let fold = 0; fold < k; fold++) {
    const train = data.filter((_, i) => i % k !== fold);
    const valid = data.filter((_, i) => i % k === fold);
    const m = fitRidge(train, features, lambda);
    for (const r of valid) pairs.push([predict(m, r), r.y]);
  }
  return metrics(pairs).mae;
}

// ---------------------------------------------------------------- fit per time class
const fmt = (x, d = 0) => x.toFixed(d);
const report = [];
const models = {};
console.log(`${rows.length} player-games from ${SRC}`);
for (const tc of TIME_CLASSES) {
  const all = rows.filter((r) => r.tc === tc);
  const train = all.filter((r) => !isTest(r));
  const test = all.filter(isTest);
  if (train.length < 200) {
    console.log(`${tc}: only ${train.length} training rows, skipping`);
    continue;
  }
  let best = null;
  const tried = [];
  for (const [setName, features] of Object.entries(FEATURE_SETS)) {
    for (const lambda of LAMBDAS) {
      const cv = crossValidate(train, features, lambda);
      tried.push({ setName, lambda, cv });
      if (!best || cv < best.cv) best = { setName, features, lambda, cv };
    }
  }
  const model = fitRidge(train, best.features, best.lambda);
  const newM = metrics(test.map((r) => [clampRound(predict(model, r)), r.y]));
  const oldM = metrics(test.filter((r) => r.old != null).map((r) => [r.old, r.y]));
  // Error and bias by rating band on the test set.
  const bands = [];
  for (let lo = 400; lo < 2800; lo += 400) {
    const inBand = test.filter((r) => r.y >= (lo === 400 ? 0 : lo) && r.y < (lo + 400 >= 2800 ? 9999 : lo + 400));
    if (inBand.length < 10) continue;
    const p = inBand.map((r) => [clampRound(predict(model, r)), r.y]);
    bands.push({
      label: lo === 400 ? "<800" : lo + 400 >= 2800 ? `${lo}+` : `${lo}-${lo + 399}`,
      n: inBand.length,
      mae: metrics(p).mae,
      bias: p.reduce((s, [a, b]) => s + a - b, 0) / p.length,
      oldMae: metrics(inBand.filter((r) => r.old != null).map((r) => [r.old, r.y])).mae,
    });
  }
  models[tc] = { features: model.features, mean: model.mean, std: model.std, coef: model.coef, intercept: model.intercept, lambda: best.lambda, testMae: Math.round(newM.mae) };
  report.push({ tc, train: train.length, test: test.length, best, newM, oldM, bands, tried });
  console.log(
    `\n${tc.toUpperCase()}: ${train.length} train / ${test.length} test player-games\n` +
      `  chosen: ${best.setName}, lambda ${best.lambda} (CV MAE ${fmt(best.cv)})\n` +
      `  test  new model: MAE ${fmt(newM.mae)}  RMSE ${fmt(newM.rmse)}  R² ${fmt(newM.r2, 3)}  within ±200: ${fmt(newM.w200)}%\n` +
      `  test  old formula: MAE ${fmt(oldM.mae)}  RMSE ${fmt(oldM.rmse)}  R² ${fmt(oldM.r2, 3)}  within ±200: ${fmt(oldM.w200)}%`
  );
  for (const b of bands) console.log(`    ${b.label.padEnd(10)} n=${String(b.n).padStart(4)}  MAE ${fmt(b.mae).padStart(4)} (old ${fmt(b.oldMae).padStart(4)})  bias ${b.bias >= 0 ? "+" : ""}${fmt(b.bias)}`);
}

if (WRITE && Object.keys(models).length) {
  const out = {
    generated: new Date().toISOString().slice(0, 10),
    engineDepth: DEPTH,
    trainedOn: rows.filter((r) => !isTest(r)).length,
    fallback: models.blitz ? "blitz" : Object.keys(models)[0],
    models,
  };
  fs.writeFileSync(
    path.join(HERE, "..", "..", "src", "core", "rating-model.js"),
    `// Generated by tools/elo/fit.mjs. Do not edit by hand; re-run the fit instead.\n` +
      `// Ridge regression per time class, trained on ${out.trainedOn} rated chess.com player-games\n` +
      `// analysed at depth ${DEPTH}. See tools/elo/REPORT.md.\n` +
      `export default ${JSON.stringify(out, null, 2)};\n`
  );
  const md = [
    "# Game-rating model: calibration report",
    "",
    `Generated ${out.generated} by \`tools/elo/fit.mjs\` from ${rows.length} player-games (rated chess.com games, analysed by this extension at depth ${DEPTH}).`,
    "Games were sampled to cover every rating band and time control evenly. 20% of games were held out as a test set; every number below is measured on that held-out set.",
    "",
    "| Time control | Train | Test | Chosen features | MAE (new) | MAE (old formula) | Within ±200 (new) | R² (new) |",
    "| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |",
    ...report.map((r) => `| ${r.tc} | ${r.train} | ${r.test} | ${r.best.setName} (λ=${r.best.lambda}) | ${fmt(r.newM.mae)} | ${fmt(r.oldM.mae)} | ${fmt(r.newM.w200)}% | ${fmt(r.newM.r2, 3)} |`),
    "",
    "MAE = mean absolute error in rating points. Bias by band shows how far the model's average guess sits from the truth in that band (negative = underestimates).",
    "",
    ...report.flatMap((r) => [
      `### ${r.tc}`,
      "",
      "| Rating band | Test games | MAE (new) | MAE (old) | Bias (new) |",
      "| --- | ---: | ---: | ---: | ---: |",
      ...r.bands.map((b) => `| ${b.label} | ${b.n} | ${fmt(b.mae)} | ${fmt(b.oldMae)} | ${b.bias >= 0 ? "+" : ""}${fmt(b.bias)} |`),
      "",
    ]),
  ].join("\n");
  fs.writeFileSync(path.join(HERE, "REPORT.md"), md + "\n");
  console.log("\nWrote src/core/rating-model.js and tools/elo/REPORT.md");
}
