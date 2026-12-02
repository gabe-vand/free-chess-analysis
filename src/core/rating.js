// Game rating: how well a player played in this game, in rating points.
//
// With the player's rating known: their rating, adjusted by how much better or worse they played
// than a typical player of that rating (like chess.com's game rating, which sits close to the
// real rating). Without it: a plain estimate from the moves alone, which is pulled towards the
// middle (one game is weak evidence). Fitted per time control on thousands of rated chess.com
// games analysed by this same extension (tools/elo/fit.mjs writes rating-model.js; method and
// held-out results in tools/elo/REPORT.md). The features are computed here, and only here, so
// training and the extension always agree.

import MODEL from "./rating-model.js";

const TOP = new Set(["best", "great", "brilliant"]);

/**
 * Per-player features from a classified game.
 * @param {{accuracy:{w,b}, acpl:{w,b}, moves:Array<[color, cls, loss]>}} g
 * @param {"w"|"b"} color
 * @returns {Object|null} null when there's too little to judge (under 8 non-book moves)
 */
export function ratingFeatures(g, color) {
  const mine = g.moves.filter((m) => m[0] === color);
  const judged = mine.filter((m) => m[1] !== "book" && m[1] !== "forced");
  const n = judged.length;
  const acc = g.accuracy && g.accuracy[color];
  const acpl = g.acpl && g.acpl[color];
  if (n < 8 || acc == null || acpl == null) return null;
  const rate = (pred) => judged.filter(pred).length / n;
  return {
    acc: acc / 100,
    acc2: (acc / 100) ** 2,
    logAcpl: Math.log1p(Math.min(acpl, 1000)),
    blunder: rate((m) => m[1] === "blunder"),
    mistake: rate((m) => m[1] === "mistake"),
    miss: rate((m) => m[1] === "miss"),
    inaccuracy: rate((m) => m[1] === "inaccuracy"),
    top: rate((m) => TOP.has(m[1])),
    excellent: rate((m) => m[1] === "excellent"),
    meanLoss: judged.reduce((s, m) => s + m[2], 0) / n,
    book: Math.min(mine.filter((m) => m[1] === "book").length, 15) / 15,
    logMoves: Math.log(n),
  };
}

/** chess.com time class from a TimeControl header ("180", "180+2", "1/86400"). */
export function timeClassOf(timeControl) {
  if (!timeControl) return null;
  if (timeControl.includes("/")) return "daily";
  const m = /^(\d+)(?:\+(\d+))?$/.exec(timeControl);
  if (!m) return null;
  const est = +m[1] + 40 * +(m[2] || 0);
  return est < 180 ? "bullet" : est < 600 ? "blitz" : "rapid";
}

/** Predicts a rating from features with one of the fitted per-time-class models. */
export function predictWith(model, features) {
  let y = model.intercept;
  model.features.forEach((name, i) => {
    y += model.coef[i] * ((features[name] - model.mean[i]) / model.std[i]);
  });
  return y;
}

/**
 * Game rating for one player in one game, or null.
 * @param rating  the player's rating, if known (from the game's headers)
 * Daily (correspondence) games use the rapid model.
 */
export function estimateGameRating(g, color, timeControl, rating) {
  const f = ratingFeatures(g, color);
  if (!f || !MODEL || !MODEL.models) return null;
  const tc = timeClassOf(timeControl);
  const model = MODEL.models[tc === "daily" ? "rapid" : tc] || MODEL.models[MODEL.fallback];
  if (!model) return null;
  const score = predictWith(model, f);
  let y = score;
  if (rating > 0 && model.typical && model.w != null) {
    // Typical score at this rating (quadratic in z), and how fast it rises with rating there.
    const q = model.typical;
    const z = (rating - 1500) / 1000;
    const typical = q[0] + q[1] * z + q[2] * z * z;
    const slope = Math.max(0.05, (q[1] + 2 * q[2] * z) / 1000);
    y = rating + model.w * ((score - typical) / slope);
  }
  return Math.round(Math.max(100, Math.min(3300, y)) / 25) * 25;
}
