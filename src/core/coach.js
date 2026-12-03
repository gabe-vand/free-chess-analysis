import { Chess } from "../lib/chess.js";

/*
 * The coach: explains moves in words, the way a human reviewer would.
 *
 * moveFacts(fen, uci) looks at one move and lists what it does: tactics (forks, pins, skewers,
 * discovered attacks, double checks, trapped pieces, removing a defender, mate threats, back-rank
 * and smothered mates, desperados, in-between moves), material (free pieces, trades, the exchange,
 * sacrifices, hanging pieces) and plans (castling, development, the centre, fianchetto, open files,
 * the seventh rank, passed pawns, outposts, king activity, pawn structure, repetition…).
 *
 * lineOutcome(fen, pv) follows an engine line and says what it achieves ("wins a knight", "mates").
 *
 * coachComment(...) puts both together for a played move, given its classification and the engine's
 * evaluations: what the move does, what it allows, and what the best move would have done.
 *
 * Everything here is pure and works in Node as well as the browser.
 */

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const PLURAL = { p: "pawns", n: "knights", b: "bishops", r: "rooks", q: "queens", k: "kings" };
const NUMBER = ["no", "a", "two", "three", "four", "five", "six", "seven", "eight"];
const other = (c) => (c === "w" ? "b" : "w");
const sqi = (s) => s.charCodeAt(0) - 97 + 8 * (s.charCodeAt(1) - 49);
const sqn = (i) => "abcdefgh"[i & 7] + (1 + (i >> 3));
const fileOf = (i) => i & 7;
const rankOf = (i) => i >> 3;
const SIDE = { w: "White", b: "Black" };

// ------------------------------------------------------------------ board geometry

function parseFen(fen) {
  const [placement, turn, castling = "-", ep = "-"] = fen.split(" ");
  const b = new Array(64).fill(null);
  let r = 7, f = 0;
  for (const ch of placement) {
    if (ch === "/") { r--; f = 0; }
    else if (ch >= "1" && ch <= "8") f += +ch;
    else { b[r * 8 + f] = { t: ch.toLowerCase(), c: ch === ch.toLowerCase() ? "b" : "w" }; f++; }
  }
  return { b, turn, castling, ep };
}

const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const on = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const dirsOf = (t) => (t === "b" ? DIAG : t === "r" ? ORTH : t === "q" ? KG : null);
const isSlider = (t) => t === "b" || t === "r" || t === "q";
const slidesAlong = (t, df, dr) => (df && dr ? t === "b" || t === "q" : t === "r" || t === "q");

/** Squares the piece on `from` attacks (a slider stops at the first piece, which is included). */
function attacksFrom(b, from) {
  const p = b[from];
  if (!p) return [];
  const f = fileOf(from), r = rankOf(from), out = [];
  if (p.t === "p") {
    const dr = p.c === "w" ? 1 : -1;
    for (const df of [-1, 1]) if (on(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
    return out;
  }
  if (p.t === "n" || p.t === "k") {
    for (const [df, dr] of p.t === "n" ? KN : KG) if (on(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
    return out;
  }
  for (const [df, dr] of dirsOf(p.t)) {
    let ff = f + df, rr = r + dr;
    while (on(ff, rr)) {
      const i = rr * 8 + ff;
      out.push(i);
      if (b[i]) break;
      ff += df; rr += dr;
    }
  }
  return out;
}

function attackersOf(b, sq, color) {
  const out = [];
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (p && p.c === color && attacksFrom(b, i).includes(sq)) out.push(i);
  }
  return out;
}

const kingSq = (b, c) => b.findIndex((p) => p && p.t === "k" && p.c === c);

/** Pieces of `color` pinned to their own king: Map(pinnedSquare -> pinnerSquare). */
function absolutePins(b, color) {
  const pins = new Map();
  const k = kingSq(b, color);
  if (k < 0) return pins;
  for (const [df, dr] of KG) {
    let f = fileOf(k) + df, r = rankOf(k) + dr, first = -1;
    while (on(f, r)) {
      const i = r * 8 + f, p = b[i];
      if (p) {
        if (first < 0) {
          if (p.c !== color) break;
          first = i;
        } else {
          if (p.c !== color && slidesAlong(p.t, df, dr)) pins.set(first, i);
          break;
        }
      }
      f += df; r += dr;
    }
  }
  return pins;
}

/** Is `sq` on the line from the king through the pinned piece to the pinner (pinner included)? */
function onPinLine(k, pinner, sq) {
  const df = Math.sign(fileOf(pinner) - fileOf(k)), dr = Math.sign(rankOf(pinner) - rankOf(k));
  let f = fileOf(k) + df, r = rankOf(k) + dr;
  while (on(f, r)) {
    const i = r * 8 + f;
    if (i === sq) return true;
    if (i === pinner) return false;
    f += df; r += dr;
  }
  return false;
}

function leastAttacker(b, sq, color, pins) {
  let best = -1, bv = Infinity;
  const k = pins ? kingSq(b, color) : -1;
  for (const i of attackersOf(b, sq, color)) {
    if (pins && pins.has(i) && !onPinLine(k, pins.get(i), sq)) continue;
    const v = VAL[b[i].t];
    if (v < bv) { bv = v; best = i; }
  }
  return best;
}

/**
 * Static exchange evaluation: material `by` wins by starting a capture sequence on `sq`
 * (each side always recaptures with its least valuable piece, and may stop when it pays to).
 * Absolute pins are respected for the first capture. 0 if `by` can't or shouldn't capture.
 */
function see(b, sq, by, pins) {
  const target = b[sq];
  if (!target || target.c === by) return 0;
  const bb = b.slice();
  let from = leastAttacker(bb, sq, by, pins || absolutePins(bb, by));
  if (from < 0) return 0;
  const gain = [VAL[target.t]];
  let onSq = bb[from];
  bb[sq] = onSq; bb[from] = null;
  let side = by, d = 0;
  for (;;) {
    side = other(side);
    const nf = leastAttacker(bb, sq, side, null);
    if (nf < 0) break;
    d++;
    gain[d] = VAL[onSq.t] - gain[d - 1];
    onSq = bb[nf];
    bb[sq] = onSq; bb[nf] = null;
    if (d > 32) break;
  }
  while (d > 0) { gain[d - 1] = -Math.max(-gain[d - 1], gain[d]); d--; }
  return gain[0];
}

/** What `by` could win right now (if it were their move): [{ sq, t, gain }], biggest first. */
function threatsBy(b, by) {
  const pins = absolutePins(b, by);
  const out = [];
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p || p.c === by || p.t === "k") continue;
    const g = see(b, i, by, pins);
    if (g > 0) out.push({ sq: i, t: p.t, gain: g });
  }
  return out.sort((x, y) => y.gain - x.gain);
}

const isDefended = (b, sq) => attackersOf(b, sq, b[sq].c).length > 0;

function material(b, c) {
  let m = 0;
  for (const p of b) if (p && p.c === c && p.t !== "k") m += VAL[p.t];
  return m;
}
const nonPawnMaterial = (b, c) => b.reduce((m, p) => m + (p && p.c === c && p.t !== "k" && p.t !== "p" ? VAL[p.t] : 0), 0);
const count = (b, c, t) => b.reduce((n, p) => n + (p && p.c === c && p.t === t ? 1 : 0), 0);

/** The same position with the other side to move (en passant cleared), or null if illegal. */
function flipTurn(fen) {
  const parts = fen.split(" ");
  parts[1] = parts[1] === "w" ? "b" : "w";
  parts[3] = "-";
  return parts.join(" ");
}

function chessAt(fen) {
  try { return new Chess(fen); } catch { /* fall through */ }
  try { return new Chess(fen, { skipValidation: true }); } catch { return null; }
}

/** A mating move for the side to move in `fen`, or null. */
function mateInOne(fen) {
  const c = chessAt(fen);
  if (!c) return null;
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    const mate = c.isCheckmate();
    c.undo();
    if (mate) return m;
  }
  return null;
}

// ------------------------------------------------------------------ naming

/** "the knight on c3", or "the queen" when there's only one. */
function pieceName(b, sq, { bare = false } = {}) {
  const p = b[sq];
  if (!p) return "the piece";
  if (bare || p.t === "k" || count(b, p.c, p.t) === 1) return "the " + NAME[p.t];
  return `the ${NAME[p.t]} on ${sqn(sq)}`;
}
function list(items) {
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
}
/** Target list for a fork etc.: "the king and rook", "both rooks". */
function targetList(types) {
  const counts = {};
  for (const t of types) counts[t] = (counts[t] || 0) + 1;
  const order = ["k", "q", "r", "b", "n", "p"].filter((t) => counts[t]);
  if (order.length === 1 && counts[order[0]] === 2) return `both ${PLURAL[order[0]]}`;
  const words = order.map((t) => (counts[t] > 1 ? `${NUMBER[counts[t]]} ${PLURAL[t]}` : NAME[t]));
  return "the " + list(words);
}
/** "a knight", "two pawns", "the queen". */
function materialWords(types) {
  const counts = {};
  for (const t of types) counts[t] = (counts[t] || 0) + 1;
  return ["q", "r", "b", "n", "p"]
    .filter((t) => counts[t])
    .map((t) => (counts[t] > 1 ? `${NUMBER[counts[t]] || counts[t]} ${PLURAL[t]}` : t === "q" ? "the queen" : `a ${NAME[t]}`));
}

// ------------------------------------------------------------------ what a move does

/**
 * Facts about one move from `fen`. Each motif is { id, pri, text, arrows? } where text is a verb
 * phrase without a subject ("forks the king and rook"), so it can follow "Nf3", "This" or
 * "Best was Nd5, which". Higher pri = more worth saying. Returns null for an illegal move.
 *
 * ctx (all optional): prevPly (the move before, {from,to,captured,san}), history (FENs before this
 * move, for repetition), ply (game ply number, for opening advice).
 */
export function moveFacts(fen, uci, ctx = {}) {
  if (!fen || !uci) return null;
  const chess = chessAt(fen);
  if (!chess) return null;
  let mv;
  try {
    mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
  const fenAfter = chess.fen();
  const B = parseFen(fen).b;
  const A = parseFen(fenAfter).b;
  const me = mv.color, op = other(me);
  const from = sqi(mv.from), to = sqi(mv.to);
  const moved = mv.piece;
  const piece = mv.promotion || mv.piece;
  const capSq = mv.flags.includes("e") ? to + (me === "w" ? -8 : 8) : to;
  const captured = mv.captured || null;
  const inCheckBefore = (() => { const c = chessAt(fen); return c ? c.inCheck() : false; })();
  const check = chess.inCheck();
  const mate = chess.isCheckmate();
  const stalemate = chess.isStalemate();
  const motifs = [];
  const add = (id, pri, text, arrows, extra) => motifs.push({ id, pri, text, arrows: arrows || [], ...(extra || {}) });
  const arrow = (a, b2, kind = "idea") => ({ from: sqn(a), to: sqn(b2), kind });
  const ply = ctx.ply ?? null;
  const moveNo = +fen.split(" ")[5] || 1;
  const queensOn = count(A, "w", "q") + count(A, "b", "q") > 0;
  const endgame = nonPawnMaterial(A, "w") + nonPawnMaterial(A, "b") <= 26 && (!queensOn || nonPawnMaterial(A, "w") + nonPawnMaterial(A, "b") <= 18);
  const opening = moveNo <= 12 && !endgame;

  // Threat maps before and after (who could win what if it were their turn).
  const opThreatsBefore = threatsBy(B, op); // what the opponent was threatening before the move
  const opThreatsAfter = threatsBy(A, op);  // what the opponent can now win (it's their move)
  const myThreatsBefore = threatsBy(B, me);
  const myThreatsAfter = check ? [] : threatsBy(A, me); // what I'd win if I moved again

  // ---- the end of the game
  if (mate) {
    const k = kingSq(A, op);
    const kingRank = rankOf(k);
    const smothered = moved === "n" && KG.every(([df, dr]) => {
      const f = fileOf(k) + df, r = rankOf(k) + dr;
      return !on(f, r) || (A[r * 8 + f] && A[r * 8 + f].c === op);
    });
    const backRank =
      !smothered && (piece === "r" || piece === "q") && kingRank === (op === "w" ? 0 : 7) && rankOf(to) === kingRank;
    if (smothered) add("smothered", 100, "delivers a smothered mate: the king is boxed in by its own pieces");
    else if (backRank) add("backrank-mate", 100, "delivers a back-rank mate");
    else add("mate", 100, "delivers checkmate");
    return finish();
  }
  if (stalemate) {
    const ahead = material(A, me) - material(A, op);
    add("stalemate", 99, ahead >= 2 ? "stalemates the opponent, throwing away the win: it's a draw" : "stalemates the opponent: it's a draw");
    return finish();
  }

  // ---- repetition
  if (ctx.history && ctx.history.length) {
    const key = (f) => f.split(" ").slice(0, 4).join(" ");
    const k = key(fenAfter);
    const seen = ctx.history.filter((f) => key(f) === k).length;
    if (seen >= 2) add("threefold", 95, "repeats the position a third time: a draw by repetition");
    else if (seen === 1) add("repeat", 30, "repeats the position");
  }

  // ---- promotion
  if (mv.promotion) {
    if (mv.promotion === "q") add("promote", 70, "promotes to a queen");
    else add("underpromote", 85, `underpromotes to a ${NAME[mv.promotion]}`);
  }

  // ---- checks
  const checkers = check ? attackersOf(A, kingSq(A, op), me) : [];
  const discoveredCheck = check && checkers.some((s) => s !== to);
  if (checkers.length >= 2) {
    add("double-check", 88, "gives double check: the king has to move", checkers.map((s) => arrow(s, kingSq(A, op))));
  } else if (discoveredCheck) {
    add("discovered-check", 84, `uncovers a discovered check from ${pieceName(A, checkers[0], { bare: true })}`, [arrow(checkers[0], kingSq(A, op))]);
  }

  // ---- escaping check
  if (inCheckBefore) {
    const kB = kingSq(B, me);
    const checkerSqs = attackersOf(B, kB, op);
    if (moved === "k") add("escape", 15, "moves the king out of check");
    else if (captured && checkerSqs.includes(capSq)) { /* the capture itself says it */ }
    else add("escape", 15, "blocks the check");
  }

  // ---- material on this move
  const mySee = captured ? (() => {
    // What the capture nets once the opponent recaptures as well as they can.
    const recapture = see(A, to, op); // what they win taking back on `to`
    return VAL[captured] - Math.max(0, recapture);
  })() : 0;
  const wasFree = captured && see(B, capSq, me) >= VAL[captured] && !isDefended(B, capSq) ;
  const isRecapture = captured && ctx.prevPly && ctx.prevPly.captured && sqi(ctx.prevPly.to) === to;
  const sacrificed = sacrificeOf(A, me, to, captured, opThreatsBefore, from);
  if (captured) {
    const capName = NAME[captured];
    if (isRecapture && mySee >= 0) {
      add("recapture", 29, `recaptures the ${capName}`);
    } else if (wasFree && captured !== "p") {
      add("free-piece", 60, `captures a free ${capName}`);
    } else if (wasFree) {
      add("free-pawn", 32, "picks up a free pawn");
    } else if (captured === "r" && (moved === "n" || moved === "b") && mySee >= 1) {
      add("win-exchange", 58, "wins the exchange: a rook for a minor piece");
    } else if (mySee >= 2 && captured !== "p") {
      add("win-material", 55, `captures the ${capName}, winning material`);
    } else if (mySee === 0 && VAL[captured] === VAL[moved] && see(A, to, op) > 0) {
      if (captured === "q") add("trade-queens", 40, "trades queens");
      else if (captured === moved) add("trade", 25, `trades ${PLURAL[captured]}`);
      else add("trade", 25, `trades a ${NAME[moved]} for a ${capName}`);
    } else if (moved === "r" && (captured === "n" || captured === "b") && mySee < 0 && mySee > -3) {
      add("exchange-sac", 70, `gives up the exchange, a rook for a ${capName}`);
    } else if (captured === "p" && mySee >= 1) {
      add("win-pawn", 30, "wins a pawn");
    } else if (mySee >= 0) {
      add("capture", 12, `takes the ${capName}`);
    }
  }
  if (mv.flags.includes("e")) add("en-passant", 35, "captures en passant");

  // Sacrifice: material left en prise on purpose (reported with lower priority; the classifier
  // and the engine line decide whether it was a good idea).
  if (sacrificed && !motifs.some((m) => m.id === "exchange-sac")) {
    add("sacrifice", ctx.brilliant ? 80 : 45, `sacrifices ${sacrificed.name}`, [], sacrificed);
  }

  // ---- desperado: a piece that was lost anyway takes something on its way out
  if (captured && moved !== "p" && moved !== "k") {
    const doomed = opThreatsBefore.find((t) => t.sq === from && t.gain >= VAL[moved] - 1);
    if (doomed && see(A, to, op) >= VAL[moved] - 1 && VAL[captured] < VAL[moved] && !isRecapture) {
      add("desperado", 50, `is a desperado: the ${NAME[moved]} was lost anyway, so it grabs the ${NAME[captured]} first`);
    }
  }

  // ---- in-between move: the opponent just captured, and instead of taking back we do something stronger
  if (ctx.prevPly && ctx.prevPly.captured && !isRecapture && !inCheckBefore) {
    const prevTo = sqi(ctx.prevPly.to);
    const couldRecapture = see(B, prevTo, me) > 0;
    const forcing = check || myThreatsAfter.some((t) => t.gain >= 3 && !myThreatsBefore.some((u) => u.sq === t.sq));
    if (couldRecapture && forcing) add("zwischenzug", 66, "is an in-between move (zwischenzug): instead of taking back at once, it makes a bigger threat first");
  }

  // ---- forks (the moved piece attacks two or more worthwhile targets)
  const forkerSafe = see(A, to, op) <= 0;
  if (forkerSafe || check) {
    const targets = [];
    for (const s of attacksFrom(A, to)) {
      const p = A[s];
      if (!p || p.c !== op) continue;
      if (p.t === "k") { targets.push(s); continue; }
      if (p.t === "p") continue;
      if (VAL[p.t] > VAL[piece] || !isDefended(A, s)) targets.push(s);
    }
    // With check, the king has to deal with it; anything else must actually be winnable.
    if (targets.length >= 2 && (forkerSafe || (check && !attackersOf(A, to, op).length))) {
      const types = targets.map((s) => A[s].t);
      const family = types.includes("k") && types.includes("q") && types.length >= 3;
      const pieceWord = piece === "p" ? "pawn" : NAME[piece];
      add(
        "fork",
        family ? 86 : 80,
        family ? `delivers a royal fork, hitting ${targetList(types)} at once` : `${piece === "q" ? "makes a double attack with the queen on" : piece === "k" ? "uses the king to fork" : "forks"} ${targetList(types)}${piece === "p" || piece === "n" ? ` with the ${pieceWord}` : ""}`,
        targets.map((s) => arrow(to, s))
      );
    }
  }

  // ---- pins and skewers made by the moved piece (if it's a slider)
  if (isSlider(piece)) {
    for (const [df, dr] of dirsOf(piece)) {
      let f = fileOf(to) + df, r = rankOf(to) + dr;
      const seen = [];
      while (on(f, r) && seen.length < 2) {
        const i = r * 8 + f;
        if (A[i]) {
          seen.push(i);
          if (A[i].c !== op) break;
        }
        f += df; r += dr;
      }
      if (seen.length < 2) continue;
      const [s1, s2] = seen;
      const p1 = A[s1], p2 = A[s2];
      if (p1.c !== op || p2.c !== op) continue;
      if (p2.t === "k" && p1.t !== "p") {
        add("pin", 62, `pins ${pieceName(A, s1)} to the king`, [arrow(to, s2)]);
      } else if (p1.t !== "k" && p1.t !== "p" && VAL[p2.t] > VAL[p1.t] && VAL[p1.t] < VAL[piece] + 3 && p2.t !== "p") {
        add("pin", 48, `pins ${pieceName(A, s1)} to ${pieceName(A, s2)}`, [arrow(to, s2)]);
      } else if ((p1.t === "k" || VAL[p1.t] > VAL[p2.t]) && p2.t !== "p" && (VAL[p2.t] >= VAL[piece] || !isDefended(A, s2)) && (p1.t === "k" || see(A, s1, me) > 0 || VAL[p1.t] > VAL[piece])) {
        if (forkerSafe || p1.t === "k") add("skewer", 78, `skewers ${pieceName(A, s1, { bare: p1.t === "k" })} and ${pieceName(A, s2)} behind it`, [arrow(to, s2)]);
      }
    }
  }

  // ---- discovered attacks: moving away opens a line for another of our pieces
  for (let s = 0; s < 64; s++) {
    const p = A[s];
    if (!p || p.c !== me || !isSlider(p.t) || s === to) continue;
    const before = new Set(attacksFrom(B, s));
    for (const t of attacksFrom(A, s)) {
      if (before.has(t)) continue;
      const q = A[t];
      if (!q || q.c !== op) continue;
      if (q.t === "k") continue; // discovered check handled above
      // If the target can just take our piece (or trade it off), it isn't much of an attack.
      if (attacksFrom(A, t).includes(s) && (VAL[q.t] <= VAL[p.t] || see(A, s, op) > 0)) continue;
      if (VAL[q.t] > VAL[p.t] || see(A, t, me) >= 3) {
        add("discovered-attack", 76, `unleashes a discovered attack: ${pieceName(A, s, { bare: true })} now hits ${pieceName(A, t)}`, [arrow(s, t)]);
      }
    }
  }

  // ---- new threats (if it were our move again)
  const newThreats = myThreatsAfter.filter((t) => !myThreatsBefore.some((u) => u.sq === t.sq && u.gain >= t.gain));
  const shown = new Set(motifs.flatMap((m) => m.arrows.map((a) => a.to)));
  const safeAttacker = (t) => attackersOf(A, t.sq, me).some((s) => see(A, s, op) <= 0);
  const bigThreats = newThreats.filter((t) => t.gain >= 2 && !shown.has(sqn(t.sq)) && safeAttacker(t));
  if (bigThreats.length >= 2 && !motifs.some((m) => m.id === "fork")) {
    add("double-attack", 72, `creates a double attack on ${targetList(bigThreats.map((t) => t.t))}`, bigThreats.map((t) => arrow(attackersOf(A, t.sq, me)[0], t.sq)));
  } else if (bigThreats.length === 1) {
    const t = bigThreats[0];
    const attacker = attackersOf(A, t.sq, me)[0];
    add("threat", 34, t.t === "q" ? "attacks the queen" : `threatens to win ${pieceName(A, t.sq)}`, attacker != null ? [arrow(attacker, t.sq)] : []);
  } else if (!motifs.some((m) => m.id === "pin" || m.id === "fork" || m.id === "skewer")) {
    // Attacking a more valuable piece with tempo, even when it can simply step away.
    const hit = attacksFrom(A, to).filter((s) => A[s] && A[s].c === op && A[s].t !== "k" && A[s].t !== "p" && VAL[A[s].t] > VAL[piece] && !attacksFrom(B, from).includes(s));
    if (hit.length && forkerSafe) add("attack", 20, `attacks ${pieceName(A, hit[0])}`, [arrow(to, hit[0])]);
  }

  // ---- pawns left hanging to us (smaller threats)
  if (!bigThreats.length) {
    const pawnHit = newThreats.find((t) => t.t === "p" && attackersOf(A, t.sq, me).includes(to));
    if (pawnHit) add("pawn-threat", 17, `attacks the pawn on ${sqn(pawnHit.sq)}`, [arrow(to, pawnHit.sq)]);
  }

  // ---- battery: the moved piece lines up behind another of ours, aiming at something
  if (isSlider(piece)) {
    for (const [df, dr] of dirsOf(piece)) {
      let f = fileOf(to) + df, r = rankOf(to) + dr, front = -1, aim = -1;
      while (on(f, r)) {
        const i = r * 8 + f;
        if (A[i]) {
          if (front < 0) {
            if (A[i].c !== me || !slidesAlong(A[i].t, df, dr)) break;
            front = i;
          } else {
            if (A[i].c === op && (A[i].t !== "p" || kingDistance(i, kingSq(A, op)) <= 1)) aim = i;
            break;
          }
        }
        f += df; r += dr;
      }
      if (front >= 0 && aim >= 0) {
        add("battery", 26, `lines up with the ${NAME[A[front].t]}, a battery aimed at ${A[aim].t === "p" ? sqn(aim) : pieceName(A, aim)}`, [arrow(to, aim)]);
        break;
      }
    }
  }

  // ---- mate threat
  if (!check) {
    const m = mateInOne(flipTurn(fenAfter));
    const hadMateThreat = !inCheckBefore && mateInOne(fen) != null;
    if (m && !hadMateThreat) add("mate-threat", 74, `threatens mate with ${m.san}`, [{ from: m.from, to: m.to, kind: "idea" }]);
  }

  // ---- trapped pieces: an attacked piece with nowhere safe to go
  const opPins = absolutePins(A, op);
  const hasSafeSquare = (board, fenOpToMove, sq) => {
    const c2 = chessAt(fenOpToMove);
    if (!c2) return { safe: true, n: 0 };
    const escapes = c2.moves({ square: sqn(sq), verbose: true });
    const safe = escapes.some((m) => {
      const bb = board.slice();
      const dest = sqi(m.to);
      const gotten = bb[dest] ? VAL[bb[dest].t] : 0;
      bb[dest] = bb[sq]; bb[sq] = null;
      return see(bb, dest, me) - gotten < 2;
    });
    return { safe, n: escapes.length };
  };
  if (!check) {
    for (const t of myThreatsAfter) {
      if (t.t === "p" || t.t === "k" || t.gain < 2 || opPins.has(t.sq)) continue;
      const nowT = hasSafeSquare(A, fenAfter, t.sq);
      if (nowT.safe || nowT.n < 1) continue;
      // It must not have been trapped already (same piece, same square, before the move).
      const wasT = B[t.sq] && B[t.sq].c === op && B[t.sq].t === t.t ? hasSafeSquare(B, flipTurn(fen), t.sq) : { safe: true };
      const wasThreatened = myThreatsBefore.some((u) => u.sq === t.sq && u.gain >= 2);
      if (wasT.safe || !wasThreatened) add("trap", 68, `traps ${pieceName(A, t.sq)}: it has no safe square`, [arrow(attackersOf(A, t.sq, me)[0], t.sq)]);
    }
  }

  // ---- removing the defender
  if (captured && !inCheckBefore) {
    for (const t of newThreats) {
      if (t.gain < 2 || t.sq === capSq) continue;
      const defendedBefore = attacksFrom(B, capSq).includes(t.sq) && B[capSq].c === op;
      if (defendedBefore) {
        add("remove-defender", 70, `removes the defender of ${pieceName(A, t.sq)}`, [arrow(attackersOf(A, t.sq, me)[0], t.sq)]);
        break;
      }
    }
  }

  // ---- what the move does for our own pieces
  if (!captured && !inCheckBefore) {
    const savedSelf = opThreatsBefore.find((t) => t.sq === from && t.gain >= 2) && !opThreatsAfter.some((t) => t.sq === to);
    if (savedSelf) add("save", 24, `moves ${pieceName(B, from)} out of danger`);
    const defended = opThreatsBefore.filter((t) => t.sq !== from && t.gain >= 1 && !opThreatsAfter.some((u) => u.sq === t.sq));
    if (defended.length && !savedSelf) {
      const t = defended[0];
      add("defend", 22, `${attacksFrom(A, to).includes(t.sq) ? "defends" : "protects"} ${pieceName(B, t.sq)}`);
    }
  }

  // ---- hanging our own material (what the opponent can now win)
  const hanging = opThreatsAfter.filter((t) => !opThreatsBefore.some((u) => u.sq === (t.sq === to ? from : t.sq) && u.gain >= t.gain) || t.sq === to);
  for (const t0 of hanging) {
    // A piece that just captured is only "hanging" beyond what it took.
    const t = t0.sq === to && captured ? { ...t0, gain: t0.gain - VAL[captured] } : t0;
    if (t.gain < 1) continue;
    const pName = pieceName(A, t.sq);
    const undefended = !isDefended(A, t.sq);
    const text = t.sq === to
      ? (t.gain >= VAL[A[to].t] ? `leaves the ${NAME[A[to].t]} where it can be taken for free` : `puts the ${NAME[A[to].t]} where it can be won`)
      : t.gain >= VAL[t.t] && undefended ? `leaves ${pName} undefended` : `leaves ${pName} vulnerable`;
    add("hangs", -t.gain, text, [], { sq: t.sq, gain: t.gain, t: t.t });
  }

  // ---- castling and the king
  if (mv.flags.includes("k") || mv.flags.includes("q")) {
    add("castle", 28, mv.flags.includes("k") ? "castles to safety" : "castles queenside, bringing the rook to the centre");
  } else if (moved === "k" && !inCheckBefore) {
    const rights = fen.split(" ")[2];
    const had = me === "w" ? /[KQ]/.test(rights) : /[kq]/.test(rights);
    if (had && !endgame) add("lose-castling", 26, "gives up the right to castle");
    else if (endgame) {
      const centre = (s) => Math.abs(fileOf(s) - 3.5) + Math.abs(rankOf(s) - 3.5);
      if (centre(to) < centre(from)) add("king-active", 26, "brings the king into play for the endgame");
    }
  } else if (moved === "r" && !captured) {
    const rights = fen.split(" ")[2];
    const homeRank = me === "w" ? 0 : 7;
    if (rankOf(from) === homeRank && (fileOf(from) === 0 || fileOf(from) === 7) && opening) {
      const flag = me === "w" ? (fileOf(from) === 7 ? "K" : "Q") : fileOf(from) === 7 ? "k" : "q";
      if (rights.includes(flag)) add("lose-castling", 18, `gives up the right to castle ${fileOf(from) === 7 ? "kingside" : "queenside"}`);
    }
  }

  // ---- opening principles
  const homeRank = me === "w" ? 0 : 7;
  if (opening && !captured) {
    if ((moved === "n" || moved === "b") && rankOf(from) === homeRank) {
      const centreHits = attacksFrom(A, to).filter((s) => [27, 28, 35, 36].includes(s)).length;
      add("develop", 20, centreHits ? `develops the ${NAME[moved]} toward the centre` : `develops the ${NAME[moved]}`);
    }
    if (moved === "p" && [27, 28, 35, 36].includes(to)) add("centre", 19, "stakes a claim in the centre");
    if (moved === "b" && [9, 14, 49, 54].includes(to)) {
      const pawnSq = to === 9 ? 17 : to === 14 ? 22 : to === 49 ? 41 : 46;
      if (A[pawnSq] && A[pawnSq].t === "p" && A[pawnSq].c === me) add("fianchetto", 21, "fianchettoes the bishop onto the long diagonal");
    }
    if (moved === "q" && moveNo <= 6 && from === homeRank * 8 + 3) {
      const undeveloped = [1, 2, 5, 6].map((f) => homeRank * 8 + f).filter((s) => B[s] && B[s].c === me && (B[s].t === "n" || B[s].t === "b")).length;
      if (undeveloped >= 3) add("early-queen", 16, "brings the queen out early, where it can be chased around");
    }
    if (moved === "p" && fileOf(from) === 5 && rankOf(from) === (me === "w" ? 1 : 6) && kingSq(B, me) === homeRank * 8 + 4) {
      add("weaken-king", 17, "weakens the king's position");
    }
    if (ctx.prevOwnPly && ctx.prevOwnPly.to === mv.from && moved !== "p" && moved !== "k" && !captured && moveNo <= 8 && !inCheckBefore && !opThreatsBefore.some((t) => t.sq === from)) {
      add("same-piece", 14, `moves the ${NAME[moved]} twice in the opening instead of developing`);
    }
  }

  // ---- rooks
  if (piece === "r" || piece === "q") {
    const ownPawnsOnFile = (f) => [...Array(8).keys()].some((r) => A[r * 8 + f] && A[r * 8 + f].t === "p" && A[r * 8 + f].c === me);
    const oppPawnsOnFile = (f) => [...Array(8).keys()].some((r) => A[r * 8 + f] && A[r * 8 + f].t === "p" && A[r * 8 + f].c === op);
    const f = fileOf(to);
    const seventh = me === "w" ? 6 : 1;
    if (piece === "r" && rankOf(to) === seventh && rankOf(from) !== seventh) add("seventh", 27, "puts the rook on the seventh rank");
    else if (piece === "r" && !captured && fileOf(from) !== f && !ownPawnsOnFile(f)) {
      add(oppPawnsOnFile(f) ? "semi-open" : "open-file", 23, oppPawnsOnFile(f) ? "puts the rook on a half-open file" : "takes the open file with the rook");
    }
    // Doubled rooks / battery
    const along = attacksFrom(A, to).filter((s) => A[s] && A[s].c === me && (A[s].t === "r" || A[s].t === "q") && fileOf(s) === f);
    if (along.length && (piece === "r") && !ownPawnsOnFile(f)) add("double-rooks", 22, "doubles the heavy pieces on the file");
  }
  // Connected rooks: first time both rooks see each other on the back rank.
  const rooksConnected = (b) => {
    const rs = [];
    for (let fl = 0; fl < 8; fl++) { const p = b[homeRank * 8 + fl]; if (p && p.c === me && p.t === "r") rs.push(fl); }
    if (rs.length !== 2) return false;
    for (let fl = rs[0] + 1; fl < rs[1]; fl++) if (b[homeRank * 8 + fl]) return false;
    return true;
  };
  if (!rooksConnected(B) && rooksConnected(A) && moveNo <= 25) add("connect-rooks", 18, "connects the rooks");

  // ---- pawns
  if (moved === "p" && !mv.promotion) {
    const passed = isPassed(A, to, me);
    const rel = me === "w" ? rankOf(to) : 7 - rankOf(to);
    if (passed && isPassed(B, from, me)) {
      if (rel === 6) add("passer-7th", 64, "pushes the passed pawn to the seventh rank, one step from promoting");
      else if (rel >= 4) add("passer-push", 36, "pushes the passed pawn");
    } else if (passed) {
      add("passer", rel >= 5 ? 45 : 31, "creates a passed pawn");
    }
    // Doubled pawns made by this capture
    if (captured) {
      const doubled = (b, f) => [...Array(8).keys()].filter((r) => b[r * 8 + f] && b[r * 8 + f].t === "p" && b[r * 8 + f].c === me).length;
      if (isRecapture && doubled(A, fileOf(to)) >= 2 && doubled(B, fileOf(to)) < 2) add("doubled", 10, "accepts doubled pawns");
    }
  }
  // Outpost: a knight on the opponent's half, defended by a pawn, that no enemy pawn can chase.
  if (piece === "n" && !captured) {
    const rel = me === "w" ? rankOf(to) : 7 - rankOf(to);
    const pawnDefended = attackersOf(A, to, me).some((s) => A[s].t === "p");
    if (rel >= 3 && rel <= 5 && pawnDefended && !canPawnAttack(A, to, op)) add("outpost", 33, "plants the knight on a strong outpost");
  }

  // ---- plain check (when nothing better describes it)
  if (check && !motifs.some((m) => ["double-check", "discovered-check", "fork", "skewer"].includes(m.id))) add("check", 18, "gives check");

  return finish();

  function finish() {
    motifs.sort((a, b2) => b2.pri - a.pri);
    return {
      san: mv.san, uci, from: mv.from, to: mv.to, color: me, piece: moved, captured, check, mate, stalemate,
      fenAfter, motifs, hanging: motifs.filter((m) => m.id === "hangs"),
    };
  }
}

const kingDistance = (a, b2) => (b2 < 0 ? 99 : Math.max(Math.abs(fileOf(a) - fileOf(b2)), Math.abs(rankOf(a) - rankOf(b2))));

function isPassed(b, sq, color) {
  const f = fileOf(sq), r = rankOf(sq);
  const dir = color === "w" ? 1 : -1;
  for (let rr = r + dir; rr >= 0 && rr < 8; rr += dir) {
    for (const ff of [f - 1, f, f + 1]) {
      if (ff < 0 || ff > 7) continue;
      const p = b[rr * 8 + ff];
      if (p && p.t === "p" && p.c !== color) return false;
    }
  }
  return true;
}

/** Could a pawn of `color` ever attack `sq` (a pawn on an adjacent file behind it, from its side)? */
function canPawnAttack(b, sq, color) {
  const f = fileOf(sq), r = rankOf(sq);
  for (const ff of [f - 1, f + 1]) {
    if (ff < 0 || ff > 7) continue;
    for (let rr = 0; rr < 8; rr++) {
      const p = b[rr * 8 + ff];
      if (!p || p.t !== "p" || p.c !== color) continue;
      if (color === "w" ? rr < r : rr > r) return true;
    }
  }
  return false;
}

/** The most material `me` leaves en prise after a move (net of what it captured), as { name, amount }. */
function sacrificeOf(A, me, to, captured, threatsBefore = [], from = -1) {
  const op = other(me);
  const pins = absolutePins(A, op);
  let worst = null;
  for (let s = 0; s < 64; s++) {
    const p = A[s];
    if (!p || p.c !== me || p.t === "k" || p.t === "p") continue;
    const g = see(A, s, op, pins);
    if (g <= 0) continue;
    // Already en prise before this move (and not the piece that moved): not a new sacrifice.
    if (s !== to && threatsBefore.some((t) => t.sq === s && t.gain >= g)) continue;
    if (!worst || g > worst.amount) worst = { sq: s, amount: g, t: p.t };
  }
  if (!worst) return null;
  const net = worst.amount - (captured ? VAL[captured] : 0);
  if (net < (worst.t === "q" || worst.t === "r" ? 2 : 1.5)) return null;
  const name = worst.t === "q" ? "the queen" : worst.sq === to ? `the ${NAME[worst.t]}` : `the ${NAME[worst.t]} on ${sqn(worst.sq)}`;
  return { name, amount: net, sq: worst.sq };
}

// ------------------------------------------------------------------ engine lines

/**
 * Follows an engine line from `fen` and says what it achieves for the side to move.
 * Returns { mate: plies|null, won: [types], lost: [types], promoted, net, plies }.
 * The material is counted at the first quiet point (no capture, no check) after `minPlies`.
 */
export function lineOutcome(fen, pv, { maxPlies = 8, minPlies = 1, alreadyLost = [] } = {}) {
  const c = chessAt(fen);
  if (!c || !pv || !pv.length) return null;
  const me = c.turn();
  const start = parseFen(fen).b;
  // Play the line; the material is read at the last "settled" point: not in check, and the
  // next move of the line isn't a capture (so we never stop in the middle of an exchange).
  const moves = [];
  for (const u of pv.slice(0, maxPlies + 1)) {
    let mv;
    try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    moves.push({ mv, fen: c.fen(), check: c.inCheck(), mate: c.isCheckmate() });
    if (moves[moves.length - 1].mate) break;
  }
  let mate = null, mated = null, settled = null;
  for (let n = 1; n <= Math.min(moves.length, maxPlies); n++) {
    const m = moves[n - 1];
    if (m.mate) {
      if (m.mv.color === me) mate = n; else mated = n;
      settled = m.fen;
      break;
    }
    const next = moves[n];
    const lastOfLine = !next;
    const quiet = !m.check && (lastOfLine ? !m.mv.captured || see(parseFen(m.fen).b, sqi(m.mv.to), other(m.mv.color)) <= 0 : !next.mv.captured);
    if (n >= minPlies && quiet) settled = m.fen;
  }
  if (!settled) settled = moves.length ? moves[Math.min(moves.length, maxPlies) - 1].fen : fen;
  const lastQuietN = moves.length;
  const endFen = settled, lastQuiet = settled;
  // If the line ended mid-exchange, let static exchange finish it off.
  const E = parseFen(mate ? endFen : lastQuiet).b;
  const delta = (c2, t) => count(E, c2, t) - count(start, c2, t);
  const won = [], lost = [];
  let promoted = false;
  for (const t of ["q", "r", "b", "n", "p"]) {
    for (let i = 0; i < -delta(other(me), t); i++) won.push(t);
    for (let i = 0; i < -delta(me, t); i++) lost.push(t);
  }
  // Promotions: our pawn count drops and a piece appears.
  for (const t of ["q", "r", "b", "n"]) {
    const extra = delta(me, t);
    if (extra > 0) {
      promoted = t;
      const pi = lost.indexOf("p");
      if (pi >= 0) lost.splice(pi, 1);
    }
  }
  // Material the side to move had just lost (the opponent's last move captured it): winning it
  // back is a recapture, not a gain.
  lost.push(...alreadyLost.filter(Boolean));
  // Cancel like-for-like trades.
  for (const t of ["q", "r", "b", "n", "p"]) {
    while (won.includes(t) && lost.includes(t)) { won.splice(won.indexOf(t), 1); lost.splice(lost.indexOf(t), 1); }
  }
  const sum = (xs) => xs.reduce((a, t) => a + VAL[t], 0);
  // Bishops and knights are worth the same: a knight for a bishop isn't worth mentioning.
  for (const [a, b2] of [["n", "b"], ["b", "n"]]) {
    while (won.includes(a) && lost.includes(b2)) { won.splice(won.indexOf(a), 1); lost.splice(lost.indexOf(b2), 1); }
  }
  return { mate, mated, won, lost, promoted, net: sum(won) - sum(lost) + (promoted ? VAL[promoted] - 1 : 0), plies: mate || lastQuietN };
}

/** "wins a knight", "wins the exchange", "wins the queen for a rook", or null. */
export function outcomeText(o) {
  if (!o) return null;
  if (o.mate) return o.mate <= 1 ? "delivers mate" : `forces mate in ${Math.ceil(o.mate / 2)}`;
  if (o.mated) return null;
  if (o.promoted && o.net >= 3) return `gets a new ${NAME[o.promoted]}`;
  if (o.net < 1) return null;
  const won = materialWords(o.won), lost = materialWords(o.lost);
  if (o.won.length === 1 && o.won[0] === "r" && o.lost.length === 1 && (o.lost[0] === "n" || o.lost[0] === "b")) return "wins the exchange";
  if (!won.length) return null;
  return `wins ${list(won)}${lost.length ? ` for ${list(lost)}` : ""}`;
}

// ------------------------------------------------------------------ the coach

const GOOD = new Set(["brilliant", "great", "best", "excellent", "good", "book", "forced"]);
const BAD = new Set(["inaccuracy", "mistake", "miss", "blunder"]);

function topMotifs(facts, n, { positive = true, minPri = 10 } = {}) {
  if (!facts) return [];
  const out = [];
  const seen = new Set();
  for (const m of facts.motifs) {
    if (positive && m.pri < minPri) continue;
    if (!positive && m.id !== "hangs") continue;
    const fam = m.id.replace(/-.*/, "");
    if (seen.has(m.id) || seen.has(fam)) continue;
    seen.add(m.id); seen.add(fam);
    out.push(m);
    if (out.length >= n) break;
  }
  return out;
}

/** "wins a knight" -> "win a knight" (after "lets White play X and …"). */
function infinitive(phrase) {
  const [w, ...rest] = phrase.split(" ");
  const map = { wins: "win", forces: "force", gets: "get", delivers: "deliver", captures: "capture", picks: "pick" };
  return [map[w] || w.replace(/s$/, ""), ...rest].join(" ");
}
function sentenceCase(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
const b = (s) => `<b>${s}</b>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * The coach's comment for game move `ply`.
 *   ply      { san, uci, color, fenBefore, fenAfter, from, to, captured }
 *   result   the classification ({ cls, best, sacrifice })
 *   before   eval of the position before the move ({ best, lines:[{pv, mate, cp}], mate })
 *   after    eval after the move
 *   ctx      { prevPly, prevOwnPly, history: FENs before the move }
 * Returns { sentences: [html], arrows: [{from,to,kind}], threat: { pv, san } | null, tags }.
 */
export function coachComment(ply, result, before, after, ctx = {}) {
  const out = { sentences: [], arrows: [], threat: null, tags: [] };
  if (!ply || !result) return out;
  const cls = result.cls;
  const mover = ply.color;
  const opp = other(mover);
  const facts = moveFacts(ply.fenBefore, ply.uci, { prevPly: ctx.prevPly, prevOwnPly: ctx.prevOwnPly, history: ctx.history, brilliant: cls === "brilliant" });
  if (!facts) return out;
  out.tags = facts.motifs.filter((m) => m.pri >= 10).map((m) => m.id);
  const say = (s) => s && out.sentences.push(s);
  const san = b(esc(ply.san));
  const bad = BAD.has(cls);
  // For a bad move, "sacrifices" is the wrong word: the coach says what it hangs instead.
  const mine = topMotifs({ motifs: facts.motifs.filter((m) => !(bad && (m.id === "sacrifice" || m.id === "exchange-sac"))) }, cls === "book" ? 1 : 2);
  const doesSentence = (subject, ms) => {
    if (!ms.length) return "";
    let s = `${subject} ${ms[0].text}.`;
    if (ms[1]) s += ` It also ${ms[1].text}.`;
    return s;
  };
  const prevLost = ctx.prevPly && ctx.prevPly.captured ? [ctx.prevPly.captured] : [];
  Object.defineProperty(out, "playedTexts", { value: mine.map((m) => m.text), enumerable: false });

  // The engine's line for the played move (when it was one of the engine's choices) shows its point.
  const playedLine = before && before.lines && before.lines.find((l) => l.pv && l.pv[0] === ply.uci);
  const playedOutcome = playedLine ? lineOutcome(ply.fenBefore, playedLine.pv, { alreadyLost: prevLost }) : null;
  // The opponent's best reply to the played move.
  const reply = after && !after.terminal && after.lines && after.lines[0];
  const replyFacts = reply && reply.pv && reply.pv[0] ? moveFacts(ply.fenAfter, reply.pv[0], { prevPly: ply }) : null;
  const replyOutcome = reply && reply.pv ? lineOutcome(ply.fenAfter, reply.pv, { alreadyLost: ply.captured ? [ply.captured] : [] }) : null;
  const replySan = replyFacts ? b(esc(replyFacts.san)) : null;

  const outcomeAlreadySaid = (o, ms) => {
    if (!o || o.mate) return !!(o && facts.mate);
    const ids = ms.map((m) => m.id);
    return o.won.length === 1 && !o.lost.length && facts.captured === o.won[0] && ids.some((i) => /free|win-|trade/.test(i));
  };
  const hadMate = before && before.mate != null && before.mate !== 0 && Math.sign(before.mate) === (mover === "w" ? 1 : -1);
  const keptMate = facts.mate || (after && after.mate != null && Math.sign(after.mate) === (mover === "w" ? 1 : -1) && after.mate !== 0) || (after && after.terminal && after.mate === 0);
  const missedMate = hadMate && !keptMate;

  if (cls === "book") {
    say(doesSentence(san, mine.slice(0, 1)));
    return out;
  }
  if (cls === "forced") {
    say(facts.mate ? doesSentence(san, mine) : "It was the only legal move.");
    return out;
  }

  if (!bad) {
    const isTop = cls === "best" || cls === "great" || cls === "brilliant";
    if (cls === "brilliant") {
      const sac = facts.motifs.find((m) => m.id === "sacrifice" || m.id === "exchange-sac");
      const rest = mine.filter((m) => m !== sac);
      say(`${san} ${sac ? sac.text : "gives up material"}${rest.length ? ` and ${rest[0].text}` : ""}.`);
      const o = outcomeText(playedOutcome);
      say(o ? `It looks risky, but it works: the line ${o}.` : "It looks risky, but the engine confirms it's the right call.");
    } else if (cls === "great") {
      say("The only good move here.");
      say(doesSentence(san, mine));
      const o = outcomeText(playedOutcome);
      say(o && !outcomeAlreadySaid(playedOutcome, mine) ? `With accurate play it ${o}.` : "Every other move was much worse.");
    } else {
      say(doesSentence(san, mine));
      const o = isTop || cls === "excellent" ? outcomeText(playedOutcome) : null;
      if (o && !outcomeAlreadySaid(playedOutcome, mine)) say(`${playedOutcome.mate ? "The line" : "With accurate play it"} ${o}.`);
      if (!out.sentences.length && isTop) say(quietPraise(facts, before, mover));
    }
    out.arrows.push(...mine.filter((m) => m.pri >= 40).flatMap((m) => m.arrows));
    if (!isTop && bestBeats(before, ply.uci)) addBest(out, ply, result, before, cls, prevLost);
    if (missedMate && !out.sentences.some((t) => /forces mate|delivers mate/.test(t))) say(`There was a forced mate in ${Math.abs(before.mate)}.`);
    return out;
  }

  // ---------------- bad moves: what went wrong
  const allowsMate = after && after.mate != null && after.mate !== 0 && Math.sign(after.mate) === (mover === "w" ? -1 : 1);
  // "Nf3 develops the knight, but it allows …" or just "Nf3 allows …".
  const but = (rest) => (mine.length ? `${san} ${mine[0].text}, but it ${rest}` : `${san} ${rest}`);
  const hangingHit = replyFacts && facts.motifs.find((m) => m.id === "hangs" && m.sq != null && sqn(m.sq) === replyFacts.to);
  const replyMotif = topMotifs(replyFacts, 1, { minPri: 30 })[0];
  const lossText = replyOutcome ? outcomeText(replyOutcome) : null;
  const endMotif = facts.motifs.find((m) => m.id === "stalemate" || m.id === "threefold");

  if (endMotif) {
    say(`${san} ${endMotif.text}.`);
  } else if (cls === "miss") {
    say(`${san} lets ${SIDE[opp]} off the hook: their last move was a mistake, and this doesn't punish it.`);
  } else if (allowsMate) {
    const n = Math.abs(after.mate);
    say(n === 1 && replySan ? but(`allows ${replySan}, mate in one.`) : but(`allows a forced mate in ${n}${replySan ? `, starting with ${replySan}` : ""}.`));
  } else if (hangingHit && hangingHit.gain >= 1) {
    const how = replyMotif && !/free|win-|capture|recapture/.test(replyMotif.id) ? `${replySan} ${replyMotif.text}` : `${SIDE[opp]} can take it with ${replySan}`;
    say(but(`${hangingHit.text}: ${how}.`));
  } else if (replyMotif && replyMotif.pri >= 45) {
    const extra = lossText && !/wins|captures|picks|mate|promotes/.test(replyMotif.text) ? ` and ${lossText}` : "";
    say(but(`allows ${replySan}, which ${replyMotif.text}${extra}.`));
  } else if (lossText && replyOutcome.net >= 1) {
    say(but(`lets ${SIDE[opp]} play ${replySan} and ${infinitive(lossText)}.`));
  } else if (facts.hanging.length && facts.hanging[0].gain >= 2) {
    say(but(`${facts.hanging[0].text}.`));
  } else if (mine.length) {
    say(`${san} ${mine[0].text}, but there was something better.`);
  } else if (replySan) {
    say(`${san} gives ${SIDE[opp]} ${cls === "inaccuracy" ? "an easier game" : "the upper hand"}${replyMotif ? `: ${replySan} ${replyMotif.text}` : ` after ${replySan}`}.`);
  }
  if (replyFacts && reply.pv) {
    out.threat = { pv: reply.pv, san: replyFacts.san };
    if (cls !== "inaccuracy") out.arrows.push({ from: replyFacts.from, to: replyFacts.to, kind: "threat" });
  }
  addBest(out, ply, result, before, cls, prevLost);
  if (missedMate && !out.sentences.some((t) => /forces mate|delivers mate/.test(t))) say(`There was a forced mate in ${Math.abs(before.mate)}.`);
  return out;
}

/** Something to say about a top move that has no tactic or plan to name. */
function quietPraise(facts, before, mover) {
  if (facts.piece === "k") return "A quiet king move, and the right one.";
  if (facts.piece === "p") return "A useful pawn move: the engine agrees.";
  return `A solid move that improves the ${NAME[facts.piece]}.`;
}

function bestBeats(before, uci) {
  const l = before && before.lines;
  return !!(l && l[0] && l[0].pv[0] !== uci);
}

/** "Best was Nd5, which forks the queen and rook and wins the exchange." */
function addBest(out, ply, result, before, cls, prevLost) {
  const bestUci = result.best || (before && before.best);
  if (!bestUci || bestUci === ply.uci) return;
  const bf = moveFacts(ply.fenBefore, bestUci, {});
  if (!bf) return;
  const line = before && before.lines && before.lines.find((l) => l.pv && l.pv[0] === bestUci);
  const o = line ? lineOutcome(ply.fenBefore, line.pv, { alreadyLost: prevLost }) : null;
  const ot = outcomeText(o);
  const motifs = topMotifs({ motifs: bf.motifs.filter((m) => m.id !== "hangs" && m.id !== "sacrifice") }, 1, { minPri: 15 });
  const verb = cls === "miss" ? `${b(esc(bf.san))} would have punished it` : `Best was ${b(esc(bf.san))}`;
  const rel = cls === "miss" ? ": it" : ", which";
  const already = (t) => /wins|captures|picks|mate|promotes/.test(t);
  let s;
  // Don't repeat what the played move already did ("moves the queen out of danger" twice).
  const playedTexts = new Set((out.playedTexts || []).map((t) => t.replace(/ on [a-h][1-8]/g, "")));
  if (motifs.length && playedTexts.has(motifs[0].text.replace(/ on [a-h][1-8]/g, ""))) motifs.length = 0;
  if (motifs.length && ot && !already(motifs[0].text)) s = `${verb}${rel} ${motifs[0].text} and ${ot}.`;
  else if (motifs.length) s = `${verb}${rel} ${motifs[0].text}.`;
  else if (ot) s = `${verb}${rel} ${ot}.`;
  else s = `${verb}.`;
  out.sentences.push(s);
  out.bestArrows = motifs.flatMap((m) => m.arrows);
}

/** Short description of a move on its own (used for explored lines and retry attempts). */
export function describeMove(fen, uci, ctx = {}) {
  const f = moveFacts(fen, uci, ctx);
  if (!f) return null;
  const mine = topMotifs(f, 2);
  const bad = f.hanging.filter((h) => h.pri <= -2)[0];
  const parts = [];
  if (mine.length) parts.push(`${b(esc(f.san))} ${list(mine.map((m) => m.text))}.`);
  if (bad) parts.push(`${mine.length ? "But it" : `${b(esc(f.san))}`} ${bad.text}.`);
  return { text: parts.join(" "), arrows: mine.filter((m) => m.pri >= 40).flatMap((m) => m.arrows), facts: f, hanging: bad || null };
}

// Exposed for tests.
export const _internals = { parseFen, see, threatsBy, absolutePins, sqi, sqn };
