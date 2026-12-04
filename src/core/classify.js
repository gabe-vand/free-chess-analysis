import { Chess } from "../lib/chess.js";
import { PIECE_VALUES as VALUE } from "./game.js";

/*
 * Move classification modelled on chess.com's published "expected points" system:
 *
 *   Best        engine's top move
 *   Excellent   0.00 – 0.02 expected points lost
 *   Good        0.02 – 0.05
 *   Inaccuracy  0.05 – 0.10
 *   Mistake     0.10 – 0.20
 *   Blunder     0.20+
 *
 * plus the special labels:
 *   Book        position is in the opening book (and every move before it was book)
 *   Forced      only legal move
 *   Brilliant   best/near-best move that sacrifices material, when you weren't already
 *               completely winning without it, and the resulting position isn't bad
 *   Great       the only good move: the top engine move, with every alternative much worse,
 *               and it changes the outcome (alternative wasn't already winning)
 *   Miss        you failed to punish the opponent's mistake (gave their gift straight back)
 *
 * Expected points = win probability (draw = half a point). The fixed curve is the standard
 * logistic one from Lichess. chess.com says its expected points depend on the player's rating as
 * well as the evaluation, so the expected-points classes (Excellent … Blunder) can use a curve
 * that gets steeper for stronger players (ratingSlope); see expectedPointsLoss below.
 * Everything else (the special labels, accuracy, the Elo features) stays on the fixed curve,
 * so results are comparable across ratings and the Elo estimate never sees the real rating.
 */

export const CLASSES = [
  "brilliant", "great", "best", "excellent", "good", "book",
  "inaccuracy", "mistake", "miss", "blunder", "forced",
];

export const LABELS = {
  brilliant: "Brilliant", great: "Great Move", best: "Best Move", excellent: "Excellent",
  good: "Good", book: "Book", inaccuracy: "Inaccuracy", mistake: "Mistake",
  miss: "Miss", blunder: "Blunder", forced: "Forced",
};


export const THRESHOLDS = { excellent: 0.02, good: 0.05, inaccuracy: 0.1, mistake: 0.2 };

/** White's win probability (0..1) for a score in white's POV. */
export function winProb(score) {
  if (!score) return 0.5;
  if (score.wp != null) return score.wp;
  if (score.mate != null) return score.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * score.cp));
}

const forMover = (wpWhite, color) => (color === "w" ? wpWhite : 1 - wpWhite);

/** The fixed curve's slope, per pawn (Lichess: 0.00368208 per centipawn). */
export const BASE_SLOPE = 0.368208;

/**
 * Slope of the expected-points curve for a player of this rating, per pawn.
 * Calibrated against chess.com's own labels (tools/compare-chesscom.mjs): for ~900-rated games
 * the fixed curve matches chess.com best and steeper curves are clearly worse; for a ~3000-rated
 * game a slope of 0.6-1.2 matches clearly better than the fixed curve. So: the fixed curve up to
 * 1200, rising linearly to 0.8 at 2600, flat above. Unknown rating: the fixed curve.
 */
export function ratingSlope(rating) {
  if (!(rating > 0)) return BASE_SLOPE;
  const t = Math.max(0, Math.min(1, (rating - 1200) / 1400));
  return BASE_SLOPE + t * (0.8 - BASE_SLOPE);
}

/** Expected points for white from an evaluation, on a curve with the given slope (per pawn). */
function expectedPoints(score, slope) {
  if (!score) return 0.5;
  if (score.mate != null) return score.wp != null ? score.wp : score.mate > 0 ? 1 : 0;
  if (score.cp == null) return score.wp != null ? score.wp : 0.5;
  return 1 / (1 + Math.exp((-slope * score.cp) / 100));
}

/**
 * Turns raw engine output for a position into an evaluation record.
 * Terminal positions (mate / stalemate) are handled without the engine.
 */
export function terminalEval(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    const whiteWins = c.turn() === "b";
    return { mate: 0, wp: whiteWins ? 1 : 0, lines: [], best: null, terminal: whiteWins ? "1-0" : "0-1" };
  }
  if (c.isStalemate() || c.isInsufficientMaterial()) {
    return { cp: 0, wp: 0.5, lines: [], best: null, terminal: "½-½" };
  }
  return null;
}

export function evalFromEngine(result) {
  const lines = result.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 14), wp: winProb(l) }));
  const top = lines[0] || { cp: 0 };
  return {
    cp: top.cp ?? null,
    mate: top.mate ?? null,
    wp: winProb(top),
    depth: top.depth,
    best: result.bestmove || (top.pv && top.pv[0]) || null,
    lines,
  };
}

/** Material the mover puts en prise with this move (0 if none). */
export function sacrificeAmount(ply) {
  const after = new Chess(ply.fenAfter);
  const me = ply.color;
  const gained = ply.captured ? VALUE[ply.captured] : 0;
  const oppMoves = after.moves({ verbose: true }).filter((m) => m.captured);
  if (!oppMoves.length) return 0;
  let worst = 0;
  const board = after.board();
  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.color !== me || sq.type === "k" || sq.type === "p") continue;
      const caps = oppMoves.filter((m) => m.to === sq.square);
      if (!caps.length) continue;
      const v = VALUE[sq.type];
      const minAttacker = Math.min(...caps.map((m) => VALUE[m.piece] || 100));
      const defended = after.attackers(sq.square, me).length > 0;
      // Net material lost if the opponent takes and we recapture (when we can).
      let lost = 0;
      if (!defended) lost = v;
      else if (minAttacker < v) lost = v - minAttacker;
      worst = Math.max(worst, lost);
    }
  }
  return Math.max(0, worst - gained);
}

function baseClass(loss) {
  if (loss <= THRESHOLDS.excellent) return "excellent";
  if (loss <= THRESHOLDS.good) return "good";
  if (loss <= THRESHOLDS.inaccuracy) return "inaccuracy";
  if (loss <= THRESHOLDS.mistake) return "mistake";
  return "blunder";
}

/**
 * Classify one ply.
 * @param ply      the move (from buildGame)
 * @param before   eval of the position before the move
 * @param after    eval of the position after the move
 * @param ctx      { prev: previous ply result, prevBefore: eval two positions back, isBook, prevPly }
 */
export function classifyPly(ply, before, after, ctx = {}) {
  const result = classifySpecialAndBase(ply, before, after, ctx);
  // The label shown: expected-points classes use the mover's rating curve (ctx.slope) when known.
  // baseCls keeps the fixed-curve label (what the Elo model was trained on).
  result.baseCls = result.cls;
  if (ctx.slope && ctx.slope !== BASE_SLOPE && EP_CLASSES.has(result.cls)) {
    const c = ply.color;
    const epLoss = Math.max(0, forMover(expectedPoints(before, ctx.slope), c) - forMover(expectedPoints(after, ctx.slope), c));
    result.epLoss = epLoss;
    result.cls = baseClass(epLoss);
  }
  // Allowing a forced mate is never "Excellent", even when the game was already lost (win% barely
  // moves at -8). Lichess's rule: a blunder, or a mistake/inaccuracy if you were already 7/10 pawns down.
  const mateFloor = allowedMateClass(ply.color, before, after);
  if (mateFloor && EP_CLASSES.has(result.cls) && SEVERITY.indexOf(result.cls) < SEVERITY.indexOf(mateFloor)) {
    result.cls = mateFloor;
  }
  return result;
}
const EP_CLASSES = new Set(["excellent", "good", "inaccuracy", "mistake", "blunder"]);
const SEVERITY = ["excellent", "good", "inaccuracy", "mistake", "blunder"];
function allowedMateClass(color, before, after) {
  const sign = color === "w" ? 1 : -1;
  const mateAgainst = (e) => e && e.mate != null && sign * e.mate < 0;
  if (!mateAgainst(after) || mateAgainst(before) || before.cp == null) return null;
  const cp = sign * before.cp;
  return cp < -999 ? "inaccuracy" : cp < -700 ? "mistake" : "blunder";
}

function classifySpecialAndBase(ply, before, after, ctx) {
  const c = ply.color;
  const wpBest = forMover(before.wp, c);
  const wpAfter = forMover(after.wp, c);
  const loss = Math.max(0, wpBest - wpAfter);
  const result = { loss, wpBest, wpAfter, best: before.best, cls: null };

  if (ctx.isBook) return { ...result, loss: 0, cls: "book" };
  if (ply.legalCount === 1) return { ...result, loss: 0, cls: "forced" };

  // Is the played move the engine's choice (or tied with it)?
  const lines = before.lines || [];
  const lineIdx = lines.findIndex((l) => l.pv[0] === ply.uci);
  const isTop =
    ply.uci === before.best ||
    (lineIdx > 0 && Math.abs(forMover(lines[lineIdx].wp, c) - forMover(lines[0].wp, c)) < 0.002 &&
      lines[lineIdx].mate === lines[0].mate);

  // Engine top moves lose nothing by definition; any drop is search noise between depths.
  if (isTop) result.loss = 0;
  let cls = isTop ? "best" : baseClass(loss);

  // Brilliant: a good sacrifice.
  if (cls === "best" || cls === "excellent") {
    const second = lines.find((l) => l.pv[0] !== ply.uci);
    const wpAlt = second ? forMover(second.wp, c) : wpBest;
    const sac = sacrificeAmount(ply);
    if (sac >= 2 && wpAfter >= 0.45 && (wpAlt < 0.9 || !second) && !ply.promotion) {
      return { ...result, cls: "brilliant", sacrifice: sac };
    }
  }

  // Great: the only good move, and it matters.
  if (cls === "best" && lines.length >= 2) {
    const alt = lines.find((l) => l.pv[0] !== ply.uci);
    if (alt) {
      const wpAlt = forMover(alt.wp, c);
      const prev = ctx.prevPly;
      const isRecapture = prev && prev.captured && ply.captured && prev.to === ply.to;
      const deliversMate = after.terminal && after.mate === 0;
      if (wpBest - wpAlt >= 0.15 && wpAlt < 0.75 && wpBest >= 0.4 && !isRecapture && !deliversMate) {
        return { ...result, cls: "great" };
      }
    }
  }

  // Miss: the opponent just erred and you handed the advantage straight back.
  if ((cls === "inaccuracy" || cls === "mistake" || cls === "blunder") && ctx.prev && ctx.prevBefore) {
    const oppErred = ctx.prev.loss >= THRESHOLDS.inaccuracy;
    const wpBeforeTheirMistake = forMover(ctx.prevBefore.wp, c);
    const gift = wpBest - wpBeforeTheirMistake;
    if (oppErred && gift >= 0.1 && wpAfter >= wpBeforeTheirMistake - 0.1) {
      return { ...result, cls: "miss" };
    }
  }

  return { ...result, cls };
}

/**
 * Accuracy formula settings. The shape is Lichess's (per-move accuracy from the win% a move gives
 * away, then a blend of a volatility-weighted mean and a harmonic mean per colour); the numbers are
 * fitted to chess.com's own accuracy for the same games (tools/elo/exp-acc-nm.mjs).
 *   k            win% curve: 1 / (1 + e^(-k * centipawns))
 *   A, B, C      per-move accuracy = A * e^(-B * win% lost) - C, plus `bonus`, capped to 0..100
 *   topIsPerfect the engine's own move counts as losing nothing (else its eval drop counts too)
 *   mix          weight of the volatility-weighted mean (the rest is the harmonic mean)
 *   wmin, wmax   clamp on each window's volatility weight
 */
// Fitted on 3,896 player-games with chess.com's accuracy; on 940 held-out ones the error vs chess.com
// is 4.2 points RMSE (Lichess's original settings: 8.6). In words: a move that gives away less than
// ~1.4% win chance counts as perfect; beyond that it drops steeply to a floor of ~21; a game's
// accuracy is mostly the harmonic mean (a few bad moves weigh heavily), and the volatility weighting
// didn't help (all weights 1).
export const ACCURACY = { k: 0.0028254, A: 98.5931, B: 0.16588, C: -1.4069, bonus: 20.114, topIsPerfect: false, mix: 0.1235, wmin: 1, wmax: 1 };
const PERFECT = new Set(["best", "great", "brilliant", "forced"]);

export function gameAccuracy(plies, evals, results, o = ACCURACY) {
  const wpOf = (e) => {
    if (!e) return 50;
    if (e.mate != null) return e.mate === 0 ? 100 * (e.wp ?? 0.5) : e.mate > 0 ? 100 : 0;
    if (e.cp == null) return 100 * (e.wp ?? 0.5);
    return 100 / (1 + Math.exp(-o.k * e.cp));
  };
  const wps = evals.map(wpOf);
  const n = plies.length;
  if (!n) return { w: null, b: null };
  const windowSize = Math.max(2, Math.min(8, Math.floor(wps.length / 10)));
  const windows = [];
  for (let i = 0; i < Math.min(windowSize, wps.length) - 2; i++) windows.push(wps.slice(0, windowSize));
  for (let i = 0; i + windowSize <= wps.length; i++) windows.push(wps.slice(i, i + windowSize));
  const std = (xs) => {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
  };
  const weights = windows.map((w) => Math.min(o.wmax, Math.max(o.wmin, std(w))));
  const per = { w: [], b: [] };
  const perMove = [];
  for (let i = 0; i < n && i < results.length; i++) {
    const color = plies[i].color;
    const cls = results[i].baseCls || results[i].cls;
    let diff;
    if (cls === "book" || (o.topIsPerfect && PERFECT.has(cls))) diff = 0;
    else diff = Math.max(0, color === "w" ? wps[i] - wps[i + 1] : wps[i + 1] - wps[i]);
    let acc = diff <= 0 ? 100 : o.A * Math.exp(-o.B * diff) - o.C;
    acc = Math.min(100, Math.max(0, acc + o.bonus));
    const m = { acc, weight: weights[i] ?? 1 };
    per[color].push(m);
    perMove.push(m);
  }
  // perMove (per ply: { acc, weight }) lets parts of the game (e.g. phases) be scored the same way.
  return { w: blendAccuracy(per.w, o), b: blendAccuracy(per.b, o), perMove };
}

/** A set of per-move accuracies ({ acc, weight }) -> one accuracy, as for a whole game. */
export function blendAccuracy(arr, o = ACCURACY) {
  if (!arr.length) return null;
  const wsum = arr.reduce((a, x) => a + x.weight, 0);
  const weighted = arr.reduce((a, x) => a + x.acc * x.weight, 0) / wsum;
  const harmonic = arr.length / arr.reduce((a, x) => a + 1 / Math.max(1, x.acc), 0);
  return o.mix * weighted + (1 - o.mix) * harmonic;
}

/** Average centipawn loss per colour (evals clamped to ±1000, mates count as ±1000). */
export function averageCpLoss(plies, evals, results) {
  const cp = (e) => (e.mate != null ? (e.mate > 0 || (e.mate === 0 && e.wp === 1) ? 1000 : -1000) : Math.max(-1000, Math.min(1000, e.cp)));
  const sum = { w: 0, b: 0 }, n = { w: 0, b: 0 };
  results.forEach((r, i) => {
    const c = plies[i].color;
    if (r.cls === "book" || r.cls === "forced") return;
    let loss = 0;
    if (r.loss > 0) {
      const sign = c === "w" ? 1 : -1;
      loss = Math.max(0, sign * (cp(evals[i]) - cp(evals[i + 1])));
    }
    sum[c] += loss;
    n[c]++;
  });
  return { w: n.w ? sum.w / n.w : null, b: n.b ? sum.b / n.b : null, moves: n };
}

/*
 * Rough "game rating": what rating typically plays a game this accurately.
 * chess.com's estimator is proprietary; this blends two public rules of thumb
 * (accuracy → rating table, and ACPL → rating curve). Treat it as ±200 or so.
 */
const ACC_TABLE = [
  [0, 100], [40, 250], [50, 400], [60, 700], [70, 1050], [75, 1300], [80, 1550],
  [85, 1850], [90, 2200], [93, 2450], [96, 2700], [98, 2900], [100, 3100],
];
export function estimateRating(accuracy, acpl, movesPlayed) {
  if (accuracy == null || acpl == null || movesPlayed < 8) return null;
  let fromAcc = ACC_TABLE[ACC_TABLE.length - 1][1];
  for (let i = 1; i < ACC_TABLE.length; i++) {
    const [a1, r1] = ACC_TABLE[i - 1], [a2, r2] = ACC_TABLE[i];
    if (accuracy <= a2) {
      fromAcc = r1 + ((accuracy - a1) / (a2 - a1)) * (r2 - r1);
      break;
    }
  }
  const fromAcpl = 3100 * Math.exp(-0.0105 * acpl);
  const est = 0.6 * fromAcc + 0.4 * fromAcpl;
  return Math.round(Math.max(100, Math.min(3200, est)) / 25) * 25;
}
