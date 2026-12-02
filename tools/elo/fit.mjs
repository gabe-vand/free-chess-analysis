// Step 3 of rating calibration: fit the game-rating model and measure it honestly.
//
//   node tools/elo/fit.mjs [--depth 16] [--write]
//
// "Game rating" answers: how well did this player play, in rating points?
//
// One game, judged on its own, says little about a player's rating: a regression from one game's
// features to rating explains only ~20-40% of the variance and is pulled hard towards the average
// (a beginner's normal game comes out ~+500, a master's ~-600). chess.com's own game ratings sit
// close to the players' real ratings (e.g. 2750 / 3050 for players rated 2932 / 3058), so they are
// evidently anchored on the rating. We do the same, with the size of the adjustment taken from data:
//
//   game rating = own rating + w * (how much better or worse than a typical game at that rating)
//
//   1. Per time class (bullet / blitz / rapid), a ridge regression turns a game's features into a
//      score (feature set and ridge strength by 5-fold cross-validation).
//   2. "Typical game at rating r": the score's average as a smooth (quadratic) function of rating.
//   3. The deviation from typical, in rating points: (score - typical(r)) / slope of typical at r.
//   4. w is chosen so the two players' game ratings explain the actual result best under the Elo
//      formula (a 400-point gap in game ratings = 10:1 odds). If "played better" is real, it has
//      to predict who won beyond the ratings; how much it does is reported on held-out games.
//   Without the player's rating (e.g. a pasted PGN without ratings) the extension falls back to
//   the plain regression score, which is the most accurate estimate from the moves alone.
//
//   * 20% of games (by game id) are held out and never used for fitting; numbers below are on them.
//   * The ratings in the data are chess.com's ratings after the game; for the result model the game's
//     own +/- ~8 points are undone first (see gamePairs), or they would leak the result.
//
// With --write, the models go to src/core/rating-model.js and a summary to tools/elo/REPORT.md
// (aggregate numbers only; no usernames or game ids).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ratingFeatures } from "../../src/core/rating.js";
import { estimateRating as oldFormula, gameAccuracy, averageCpLoss, winProb } from "../../src/core/classify.js";
import { gameFromPgn } from "../../src/core/game.js";
import { makeBook } from "../../src/core/book.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const DEPTH = +arg("depth", 16);
const WRITE = process.argv.includes("--write");
const SRC = path.join(HERE, "data", `analyzed-d${DEPTH}.jsonl`);
const TIME_CLASSES = ["bullet", "blitz", "rapid"];

// The rates of Best and Excellent moves are deliberately not offered: which near-equal move counts
// as the engine's "best" flips between engine runs (about 20% of labels differ between a single
// engine and the extension's parallel pool, tools/compare-pool.mjs), so a model leaning on them
// tracks engine settings rather than play. Everything below is stable across runs.
const FEATURE_SETS = {
  "accuracy + ACPL": ["acc", "logAcpl"],
  "accuracy curve + ACPL": ["acc", "acc2", "logAcpl"],
  "stable features": ["acc", "acc2", "logAcpl", "meanLoss", "blunder", "mistake", "miss", "inaccuracy", "book", "logMoves"],
};
const LAMBDAS = [0.01, 0.1, 1, 3, 10, 30, 100, 300];

// ---------------------------------------------------------------- data
// The games were analysed with whatever opening book existed at the time. The extension now uses
// a larger book, and book moves feed the features (they don't count as judged moves, and their
// loss is 0 in accuracy), so re-apply the current book to every game and recompute accuracy and
// ACPL exactly as the extension would. Everything needed is stored: the moves (from games.jsonl),
// each position's evaluation, and each move's expected-points loss.
const SRC_DIR = path.join(HERE, "..", "..", "src");
const BOOK = makeBook(
  JSON.parse(fs.readFileSync(path.join(SRC_DIR, "data", "openings.json"), "utf8")),
  fs.existsSync(path.join(SRC_DIR, "data", "book.txt")) ? fs.readFileSync(path.join(SRC_DIR, "data", "book.txt"), "utf8") : ""
);
const pgnById = new Map();
for (const line of fs.readFileSync(path.join(HERE, "data", "games.jsonl"), "utf8").split("\n")) {
  if (line) {
    const g = JSON.parse(line);
    pgnById.set(g.id, g.pgn);
  }
}
const bookStats = { games: 0, before: 0, after: 0 };
function withCurrentBook(g) {
  const pgn = pgnById.get(g.id);
  if (!pgn) return g;
  const game = gameFromPgn(pgn);
  if (game.plies.length < g.moves.length) return g;
  let n = 0;
  while (n < g.moves.length && BOOK.has(game.plies[n].fenAfter)) n++;
  const before = g.moves.findIndex((m) => m[1] !== "book");
  bookStats.games++;
  bookStats.before += before < 0 ? g.moves.length : before;
  bookStats.after += n;
  const moves = g.moves.map((m, i) => (i < n ? [m[0], "book", 0] : m));
  // Rebuild what gameAccuracy / averageCpLoss read. Checkmate is stored as mate 0: the winner
  // comes from the result.
  const evals = g.evals.map(([cp, mate]) => {
    if (mate === 0) return { mate: 0, wp: g.result === "1-0" ? 1 : g.result === "0-1" ? 0 : 0.5 };
    const e = { cp, mate };
    e.wp = winProb(e);
    return e;
  });
  const results = moves.map((m) => ({ cls: m[1], loss: m[2] }));
  const plies = moves.map((m) => ({ color: m[0] }));
  const accuracy = gameAccuracy(plies, evals, results);
  const acpl = averageCpLoss(plies, evals, results);
  return { ...g, moves, accuracy, acpl: { w: acpl.w, b: acpl.b } };
}

const rows = [];
for (const line of fs.readFileSync(SRC, "utf8").split("\n")) {
  if (!line) continue;
  const g = withCurrentBook(JSON.parse(line));
  if (!TIME_CLASSES.includes(g.timeClass)) continue;
  const score = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result];
  for (const color of ["w", "b"]) {
    const f = ratingFeatures(g, color);
    if (!f) continue;
    const judged = g.moves.filter((m) => m[0] === color && m[1] !== "book" && m[1] !== "forced").length;
    rows.push({
      id: g.id,
      color,
      tc: g.timeClass,
      y: color === "w" ? g.white : g.black,
      score: score == null ? null : color === "w" ? score : 1 - score,
      f,
      old: oldFormula(g.accuracy[color], g.acpl[color], judged),
    });
  }
}
// Deterministic split by game id, so both players of a game land on the same side.
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const isTest = (r) => hash(r.id) % 5 === 0;

// ---------------------------------------------------------------- maths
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
const rawScore = (m, r) => m.features.reduce((y, name, i) => y + m.coef[i] * ((r.f[name] - m.mean[i]) / m.std[i]), m.intercept);
const clampRound = (y) => Math.round(Math.max(100, Math.min(3300, y)) / 25) * 25;
const fmt = (x, d = 0) => x.toFixed(d);

function crossValidate(data, features, lambda, k = 5) {
  const pairs = [];
  for (let fold = 0; fold < k; fold++) {
    const m = fitRidge(data.filter((_, i) => i % k !== fold), features, lambda);
    data.forEach((r, i) => i % k === fold && pairs.push([rawScore(m, r), r.y]));
  }
  return metrics(pairs).mae;
}
/** Out-of-fold scores for every row (5 folds), so later steps aren't flattered by in-sample fits. */
function outOfFold(data, features, lambda, k = 5) {
  const out = new Map();
  for (let fold = 0; fold < k; fold++) {
    const m = fitRidge(data.filter((_, i) => i % k !== fold), features, lambda);
    data.forEach((r, i) => i % k === fold && out.set(r, rawScore(m, r)));
  }
  return out;
}
/** Least-squares quadratic s = c0 + c1 z + c2 z^2, z = (rating - 1500) / 1000. */
function fitQuadratic(pairs) {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  for (const [z, s] of pairs) {
    const v = [1, z, z * z];
    for (let i = 0; i < 3; i++) {
      b[i] += v[i] * s;
      for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j];
    }
  }
  return solve(A, b);
}
const zOf = (rating) => (rating - 1500) / 1000;
const typical = (q, rating) => { const z = zOf(rating); return q[0] + q[1] * z + q[2] * z * z; };
// d(score)/d(rating): the quadratic's slope, per rating point; floored so a flat stretch can't blow up.
const slopeAt = (q, rating) => Math.max(0.05, (q[1] + 2 * q[2] * zOf(rating)) / 1000);
const deviation = (q, rating, s) => (s - typical(q, rating)) / slopeAt(q, rating);
const eloExpected = (diff) => 1 / (1 + 10 ** (-diff / 400));
/** Mean log-loss of the game results given each pair's rating difference and deviations. */
function resultLogLoss(pairs, w) {
  let L = 0;
  for (const p of pairs) {
    const e = Math.min(1 - 1e-6, Math.max(1e-6, eloExpected(p.rw - p.rb + w * (p.dw - p.db))));
    L -= p.y * Math.log(e) + (1 - p.y) * Math.log(1 - e);
  }
  return L / pairs.length;
}
/** Both players of each game, with their ratings and deviations. */
function gamePairs(data, dev) {
  const byId = new Map();
  for (const r of data) {
    if (r.score == null) continue;
    const e = byId.get(r.id) || {};
    e[r.color] = r;
    byId.set(r.id, e);
  }
  const pairs = [];
  for (const { w, b } of byId.values()) {
    if (!w || !b) continue;
    // The stored ratings are after the game, so they already contain its result (winner ~+8,
    // loser ~-8): that would hand the "ratings alone" baseline the answer. Undo the change with
    // an Elo update (K = 16, about chess.com's usual +/-8) to get the ratings going in.
    const e = eloExpected(w.y - b.y);
    const delta = 16 * (w.score - e);
    pairs.push({ rw: w.y - delta, rb: b.y + delta, dw: dev(w), db: dev(b), y: w.score });
  }
  return pairs;
}

// ---------------------------------------------------------------- fit per time class
const report = [];
const models = {};
console.log(`${rows.length} player-games from ${SRC}`);
console.log(`opening book re-applied: ${bookStats.games} games, average book moves per game ${(bookStats.before / bookStats.games).toFixed(1)} -> ${(bookStats.after / bookStats.games).toFixed(1)}`);
for (const tc of TIME_CLASSES) {
  const all = rows.filter((r) => r.tc === tc);
  const train = all.filter((r) => !isTest(r));
  const test = all.filter(isTest);
  if (train.length < 200) {
    console.log(`${tc}: only ${train.length} training rows, skipping`);
    continue;
  }
  // 1. Regression: features -> score.
  let best = null;
  for (const [setName, features] of Object.entries(FEATURE_SETS)) {
    for (const lambda of LAMBDAS) {
      const cv = crossValidate(train, features, lambda);
      if (!best || cv < best.cv) best = { setName, features, lambda, cv };
    }
  }
  const model = fitRidge(train, best.features, best.lambda);
  const oof = outOfFold(train, best.features, best.lambda);

  // 2. Typical score at each rating (training games, out-of-fold scores).
  const q = fitQuadratic(train.map((r) => [zOf(r.y), oof.get(r)]));

  // 3-4. Choose w by the results of the training games.
  const trainPairs = gamePairs(train, (r) => deviation(q, r.y, oof.get(r)));
  let w = 0;
  for (let cand = 0; cand <= 1.5001; cand += 0.01) if (resultLogLoss(trainPairs, cand) < resultLogLoss(trainPairs, w)) w = cand;

  // ---- held-out evaluation
  const testScore = (r) => rawScore(model, r);
  const gameRating = (r) => clampRound(r.y + w * deviation(q, r.y, testScore(r)));
  const testPairs = gamePairs(test, (r) => deviation(q, r.y, testScore(r)));
  const llRatings = resultLogLoss(testPairs, 0);
  const llGame = resultLogLoss(testPairs, w);
  const winnerRight = (useW) => {
    const decided = testPairs.filter((p) => p.y !== 0.5);
    const ok = decided.filter((p) => (p.rw - p.rb + useW * (p.dw - p.db) > 0) === (p.y === 1)).length;
    return (100 * ok) / decided.length;
  };
  const regression = metrics(test.map((r) => [clampRound(testScore(r)), r.y]));
  const old = metrics(test.filter((r) => r.old != null).map((r) => [r.old, r.y]));
  // Per rating band: does the anchored rating stay centred on the real rating (mean adjustment ~0),
  // and how big are the adjustments (SD)?
  const bands = [];
  for (let lo = 400; lo < 2800; lo += 400) {
    const inBand = test.filter((r) => r.y >= (lo === 400 ? 0 : lo) && r.y < (lo + 400 >= 2800 ? 9999 : lo + 400));
    if (inBand.length < 10) continue;
    const adj = inBand.map((r) => gameRating(r) - r.y);
    const mean = adj.reduce((s, x) => s + x, 0) / adj.length;
    const sd = Math.sqrt(adj.reduce((s, x) => s + (x - mean) ** 2, 0) / adj.length);
    const reg = metrics(inBand.map((r) => [clampRound(testScore(r)), r.y]));
    const regBias = inBand.reduce((s, r) => s + clampRound(testScore(r)) - r.y, 0) / inBand.length;
    bands.push({ label: lo === 400 ? "<800" : lo + 400 >= 2800 ? `${lo}+` : `${lo}-${lo + 399}`, n: inBand.length, mean, sd, regMae: reg.mae, regBias });
  }
  models[tc] = {
    features: model.features, mean: model.mean, std: model.std, coef: model.coef, intercept: model.intercept,
    typical: q.map((v) => +v.toFixed(3)),
    w: +w.toFixed(2),
    lambda: best.lambda,
    regressionTestMae: Math.round(regression.mae),
  };
  const r = { tc, train: train.length, test: test.length, games: testPairs.length, best, w, llRatings, llGame, winR: winnerRight(0), winG: winnerRight(w), regression, old, bands };
  report.push(r);
  console.log(
    `\n${tc.toUpperCase()}: ${train.length} train / ${test.length} test player-games (${testPairs.length} test games)\n` +
      `  score regression: ${best.setName}, lambda ${best.lambda}; adjustment scale w = ${w.toFixed(2)}\n` +
      `  results explained (log-loss, lower is better): ratings alone ${llRatings.toFixed(4)}, game ratings ${llGame.toFixed(4)} (${((100 * (llRatings - llGame)) / llRatings).toFixed(1)}% better)\n` +
      `  winner predicted: ratings alone ${r.winR.toFixed(1)}%, game ratings ${r.winG.toFixed(1)}%\n` +
      `  moves-only fallback (no rating): MAE ${fmt(regression.mae)}, within ±400 ${fmt(regression.w400)}%  |  old formula: MAE ${fmt(old.mae)}, within ±400 ${fmt(old.w400)}%`
  );
  for (const b of bands) {
    console.log(`    ${b.label.padEnd(10)} n=${String(b.n).padStart(4)}  game rating - rating: mean ${(b.mean >= 0 ? "+" : "") + fmt(b.mean)}, SD ${fmt(b.sd)}   | fallback MAE ${fmt(b.regMae)}, bias ${(b.regBias >= 0 ? "+" : "") + fmt(b.regBias)}`);
  }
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
      `// Per time class: a ridge regression score from the game's features; "typical" is the average\n` +
      `// score by rating (quadratic in z = (rating - 1500) / 1000); w scales the deviation from typical\n` +
      `// into the game rating. Trained on ${out.trainedOn} rated chess.com player-games analysed at depth\n` +
      `// ${DEPTH}. See tools/elo/REPORT.md.\n` +
      `export default ${JSON.stringify(out, null, 2)};\n`
  );
  const pct = (a, b) => ((100 * (a - b)) / a).toFixed(1);
  const md = [
    "# Game rating: calibration report",
    "",
    `Generated ${out.generated} by \`tools/elo/fit.mjs\` from ${rows.length} player-games: rated chess.com games, sampled evenly across rating bands and time controls, analysed by this extension at depth ${DEPTH}. 20% of games were held out; every number below is measured on them.`,
    "",
    "## How the game rating works",
    "",
    "One game, judged on its own, says little about a player's rating. So, like chess.com's (whose game ratings sit close to the players' real ratings), the game rating starts from the player's rating and adjusts it by how much better or worse they played than a typical player of that rating:",
    "",
    "> game rating = rating + w × (this game's score − typical score at that rating) ÷ (how fast the typical score rises with rating)",
    "",
    "The score comes from a ridge regression on the game's features (accuracy, centipawn loss, rates of each move class, book moves, game length). The scale w is chosen so the two players' game ratings best explain the actual result under the Elo formula (a 400-point gap = 10:1 odds). If a pasted game has no ratings, the plain regression estimate is shown instead.",
    "",
    "| Time control | Test games | w | Results explained (log-loss): ratings alone | game ratings | Winner predicted: ratings alone | game ratings |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.map((r) => `| ${r.tc} | ${r.games} | ${r.w.toFixed(2)} | ${r.llRatings.toFixed(4)} | ${r.llGame.toFixed(4)} (${pct(r.llRatings, r.llGame)}% better) | ${r.winR.toFixed(1)}% | ${r.winG.toFixed(1)}% |`),
    "",
    "Per rating band, the game rating stays centred on the real rating (mean adjustment near 0); the SD shows how far a single game typically moves it.",
    "",
    ...report.flatMap((r) => [
      `### ${r.tc}`,
      "",
      "| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |",
      "| --- | ---: | ---: | ---: | ---: | ---: |",
      ...r.bands.map((b) => `| ${b.label} | ${b.n} | ${b.mean >= 0 ? "+" : ""}${fmt(b.mean)} | ${fmt(b.sd)} | ${fmt(b.regMae)} | ${b.regBias >= 0 ? "+" : ""}${fmt(b.regBias)} |`),
      "",
    ]),
    "## Moves-only fallback (no rating available)",
    "",
    "| Time control | MAE | Within ±400 | Old hand-made formula: MAE | Within ±400 |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...report.map((r) => `| ${r.tc} | ${fmt(r.regression.mae)} | ${fmt(r.regression.w400)}% | ${fmt(r.old.mae)} | ${fmt(r.old.w400)}% |`),
    "",
    "From the moves alone the estimate is pulled towards the middle (beginners come out too high, masters too low); that is why the rating-anchored version is used whenever the rating is known.",
    "",
    "Notes: the ratings in the data are chess.com's ratings after each game (a ±~8 point leak of the result). The opening book used for the features is the extension's current one, re-applied to every game.",
  ].join("\n");
  fs.writeFileSync(path.join(HERE, "REPORT.md"), md + "\n");
  console.log("\nWrote src/core/rating-model.js and tools/elo/REPORT.md");
}
