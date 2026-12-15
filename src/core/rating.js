// Game rating: the level each player performed at in this game, in rating points.
//
// Elo's model: in any one game a player performs at their rating plus some "form" (good day, bad
// day), and the better performance wins. The game rating is the best estimate of that performance
// from the moves of BOTH players: each player's move quality is measured against what is typical
// for that matchup (your rating and your opponent's), and comparing the two players of the same
// game cancels out how hard the game was. The fitted model predicts game-to-game form. The
// displayed rating gives the form estimate more room and uses more evidence from the player's
// own moves as their accuracy approaches 100%.
//
// Without ratings (e.g. a pasted PGN): a plain estimate from the moves alone, which is pulled
// towards the middle (one game is weak evidence of someone's level).
//
// Model parameters per time control are in rating-model.js. The features are computed here, and
// only here.

import MODEL from "./rating-model.js";
import { lichessSpeed, toReferenceScale, fromReferenceScale } from "./rating-scale.js";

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

/** Moves-only regression (the no-rating fallback). */
export function predictWith(model, features) {
  let y = model.intercept;
  model.features.forEach((name, i) => {
    y += model.coef[i] * ((features[name] - model.mean[i]) / model.std[i]);
  });
  return y;
}

/**
 * Ratings going into the game. chess.com's PGN headers carry each player's rating AFTER the game,
 * which already contains its result (about +8 for a win); undo that with an Elo update.
 */
export function preGameRatings(post, result, K = (MODEL && MODEL.preK) || 16) {
  const s = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[result];
  if (s == null || !(post.w > 0) || !(post.b > 0)) return { ...post };
  const e = 1 / (1 + 10 ** ((post.b - post.w) / 400));
  const d = K * (s - e);
  return { w: post.w - d, b: post.b + d };
}

/** A player's move-quality signal: features against what's typical for this matchup, weighted. */
// The "typical" curves are only trusted between 250 and 2900.
const zOf = (r) => (Math.max(250, Math.min(2900, r)) - 1500) / 1000;
function quality(p, f, own, opp) {
  const z = zOf(own), o = zOf(opp);
  const basis = [1, z, z * z, o, o * o, z * o];
  let x = 0;
  p.names.forEach((name, j) => {
    const typical = p.typ[j].reduce((s, c, i) => s + c * basis[i], 0);
    x += (p.beta[j] * (f[name] - typical)) / p.sd[j];
  });
  return x;
}

const round = (y) => Math.round(Math.max(100, Math.min(3300, y)) / 25) * 25;

/**
 * Game ratings for both players, or null for a player whose moves can't be judged.
 * @param g            { accuracy, acpl, moves } as built by analyzer.summarize
 * @param timeControl  TimeControl header
 * @param ratings      { w, b } ratings from the headers (after the game, as chess.com reports them), or nulls
 * @param result       Result header ("1-0", "0-1", "1/2-1/2", "*")
 * @param opts         { site: "chesscom" | "lichess" }. Lichess ratings are on another scale and
 *                     its headers carry ratings from BEFORE the game: they're converted to
 *                     the reference scale for the model and the answer is converted back.
 */
export function gameRatings(g, timeControl, ratings = {}, result, opts = {}) {
  const out = { w: null, b: null };
  if (!MODEL || !MODEL.models) return out;
  const tc = timeClassOf(timeControl);
  const want = tc === "daily" ? "rapid" : tc;
  const modelClass = MODEL.models[want] ? want : MODEL.fallback;
  const model = MODEL.models[modelClass];
  if (!model) return out;
  const lichess = opts.site === "lichess";
  const speed = lichess ? lichessSpeed(timeControl) : null;
  const toRef = (r) => (lichess ? toReferenceScale(r, speed, modelClass) : r);
  const fromRef = (r) => (lichess ? fromReferenceScale(r, modelClass, speed) : r);
  const f = { w: ratingFeatures(g, "w"), b: ratingFeatures(g, "b") };
  const p = model.pair;
  if (p && ratings.w > 0 && ratings.b > 0) {
    const pre = lichess
      ? { w: toRef(ratings.w), b: toRef(ratings.b) } // already pre-game; on the reference scale
      : preGameRatings(ratings, result);
    const x = {};
    for (const c of ["w", "b"]) if (f[c]) x[c] = quality(p, f[c], pre[c], pre[c === "w" ? "b" : "w"]);
    for (const c of ["w", "b"]) {
      if (x[c] == null) continue;
      const o = c === "w" ? "b" : "w";
      // White's moves score a little higher in an even game (first-move edge): split it evenly.
      const edge = c === "w" ? p.mu / 2 : -p.mu / 2;
      const perf = x[o] != null ? p.own * (x[c] - edge) + p.opp * (x[o] + edge) : p.solo * (x[c] - edge);
      const estimate = pre[c] + 1.2 * perf;
      // For clean games, let the moves-only model pull a low estimate up. Its influence
      // increases from zero at 90% accuracy to 45% at 100%.
      const moveWeight = 0.45 * Math.max(0, (Math.min(f[c].acc, 1) - 0.9) / 0.1);
      const upside = Math.max(0, predictWith(model, f[c]) - estimate);
      out[c] = round(fromRef(estimate + moveWeight * upside));
    }
    return out;
  }
  // No ratings: moves-only estimate.
  for (const c of ["w", "b"]) if (f[c]) out[c] = round(fromRef(predictWith(model, f[c])));
  return out;
}
