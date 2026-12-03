import { terminalEval, evalFromEngine, classifyPly, gameAccuracy, averageCpLoss, estimateRating, ratingSlope } from "./classify.js";
import { gameRatings } from "./rating.js";
import RATING_MODEL from "./rating-model.js";

export const ANALYSIS_VERSION = 1;

export { makeBook } from "./book.js"; // opening book: named openings + positions strong players reach

/**
 * Evaluate every position of the game, with one engine or several in parallel.
 *
 * Each engine takes one contiguous stretch of the game and goes through it in order. Stockfish's
 * result at a fixed depth depends on its hash table (what it searched just before), so handing
 * out positions first-come-first-served would make the review depend on timing; fixed stretches
 * keep it deterministic: the same game and pool size always give the same review.
 *
 * onProgress(i, evals, done) fires as each position completes (not necessarily in order).
 */
export async function evaluateGame(game, engines, { depth = 16, movetime = 4000, onProgress, isCancelled } = {}) {
  const pool = Array.isArray(engines) ? engines : [engines];
  const n = game.positions.length;
  const evals = new Array(n);
  let done = 0;
  const cancelled = () => !!(isCancelled && isCancelled());
  const search = async (engine, i) => {
    const fen = game.positions[i];
    return terminalEval(fen) || evalFromEngine(await engine.analyze(fen, { depth, multiPV: 2, movetime }));
  };
  const k = Math.max(1, Math.min(pool.length, Math.floor(n / 4)));
  const bounds = Array.from({ length: k + 1 }, (_, j) => Math.round((j * n) / k));
  async function work(engine, from, to) {
    engine.newGame();
    for (let i = from; i < to; i++) {
      if (cancelled()) return;
      const ev = await search(engine, i);
      if (cancelled()) return;
      evals[i] = ev;
      done++;
      onProgress && onProgress(i, evals, done);
    }
  }
  await Promise.all(pool.slice(0, k).map((e, j) => work(e, bounds[j], bounds[j + 1])));
  return cancelled() ? null : evals;
}

/** Classify every ply for which evals are available. Pure. */
export function classifyGame(game, evals, book) {
  const results = [];
  // Each player's expected-points curve follows their rating (from the game's headers, if any).
  const h = game.headers || {};
  const slope = { w: ratingSlope(+h.WhiteElo), b: ratingSlope(+h.BlackElo) };
  let inBook = !!book;
  let opening = null;
  for (let i = 0; i < game.plies.length; i++) {
    const ply = game.plies[i];
    if (!evals[i] || !evals[i + 1]) break;
    const isBook = inBook && book.has(ply.fenAfter);
    if (!isBook) inBook = false;
    else {
      const nm = book.name(ply.fenAfter);
      if (nm) opening = { eco: nm[0], name: nm[1] };
    }
    results.push(
      classifyPly(ply, evals[i], evals[i + 1], {
        isBook,
        prev: results[i - 1],
        slope: slope[ply.color],
        prevBefore: i > 0 ? evals[i - 1] : null,
        prevPly: game.plies[i - 1],
      })
    );
  }
  return { results, opening };
}

/** Which site's rating scale the game's ratings are on: Lichess games are recognised by their link. */
export function siteOf(game) {
  const h = game.headers || {};
  const lichess = /lichess\.org/i.test(h.Site || "") || /lichess\.org/i.test(game.source || "") || String(game.key || "").startsWith("lichess-");
  return lichess ? "lichess" : "chesscom";
}

export function summarize(game, evals, results) {
  const counts = { w: {}, b: {} };
  results.forEach((r, i) => {
    const c = game.plies[i].color;
    counts[c][r.cls] = (counts[c][r.cls] || 0) + 1;
  });
  // (A plain every() would skip the holes a parallel run leaves while it's in progress.)
  const complete = game.positions.every((_, i) => !!evals[i]);
  if (!complete) return { counts, accuracy: null, acpl: null, rating: null };
  const accuracy = gameAccuracy(game.plies, evals, results);
  const acpl = averageCpLoss(game.plies, evals, results);
  // Fitted model (tools/elo) when available; otherwise the original hand-made formula.
  // The Elo model reads the fixed-curve labels (baseCls), like the data it was trained on.
  const g = { accuracy, acpl, moves: results.map((r, i) => [game.plies[i].color, r.baseCls || r.cls, r.loss]) };
  const h = game.headers || {};
  const rating = RATING_MODEL
    ? gameRatings(g, h.TimeControl, { w: +h.WhiteElo || null, b: +h.BlackElo || null }, h.Result, { site: siteOf(game) })
    : { w: estimateRating(accuracy.w, acpl.w, acpl.moves.w), b: estimateRating(accuracy.b, acpl.b, acpl.moves.b) };
  return { counts, accuracy, acpl, rating };
}
