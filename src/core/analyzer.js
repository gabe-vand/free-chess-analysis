import { terminalEval, evalFromEngine, classifyPly, gameAccuracy, averageCpLoss, estimateRating } from "./classify.js";
import { estimateGameRating } from "./rating.js";
import RATING_MODEL from "./rating-model.js";

export const ANALYSIS_VERSION = 1;

/** Opening book lookup built from data/openings.json ({ epd: 0 | [eco, name] }). */
export function makeBook(openings) {
  const epd = (fen) => fen.split(" ").slice(0, 4).join(" ");
  return {
    has: (fen) => epd(fen) in openings,
    name: (fen) => openings[epd(fen)] || null,
  };
}

/** Evaluate every position of the game, calling onProgress as each one completes. */
export async function evaluateGame(game, engine, { depth = 16, movetime = 4000, onProgress, isCancelled } = {}) {
  engine.newGame();
  const evals = [];
  for (let i = 0; i < game.positions.length; i++) {
    if (isCancelled && isCancelled()) return null;
    const fen = game.positions[i];
    let ev = terminalEval(fen);
    if (!ev) {
      const res = await engine.analyze(fen, { depth, multiPV: 2, movetime });
      ev = evalFromEngine(res);
    }
    evals[i] = ev;
    onProgress && onProgress(i, evals);
  }
  return evals;
}

/** Classify every ply for which evals are available. Pure. */
export function classifyGame(game, evals, book) {
  const results = [];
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
        prevBefore: i > 0 ? evals[i - 1] : null,
        prevPly: game.plies[i - 1],
      })
    );
  }
  return { results, opening };
}

export function summarize(game, evals, results) {
  const counts = { w: {}, b: {} };
  results.forEach((r, i) => {
    const c = game.plies[i].color;
    counts[c][r.cls] = (counts[c][r.cls] || 0) + 1;
  });
  const complete = evals.length === game.positions.length && evals.every(Boolean);
  if (!complete) return { counts, accuracy: null, acpl: null, rating: null };
  const accuracy = gameAccuracy(game.plies, evals, results);
  const acpl = averageCpLoss(game.plies, evals, results);
  // Fitted model (tools/elo) when available; otherwise the original hand-made formula.
  const g = { accuracy, acpl, moves: results.map((r, i) => [game.plies[i].color, r.cls, r.loss]) };
  const tc = game.headers && game.headers.TimeControl;
  const rate = (c) => (RATING_MODEL ? estimateGameRating(g, c, tc) : estimateRating(accuracy[c], acpl[c], acpl.moves[c]));
  const rating = { w: rate("w"), b: rate("b") };
  return { counts, accuracy, acpl, rating };
}
