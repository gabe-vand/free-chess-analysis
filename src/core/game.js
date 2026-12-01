import { Chess } from "../lib/chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/**
 * Replays a list of moves ({from,to,promotion} objects or SAN strings) from startFen.
 * Stops at the first illegal move and reports it in `warning`.
 */
export function buildGame({ startFen = START_FEN, moves = [], headers = {}, key = null, source = null }) {
  const chess = new Chess(startFen);
  const plies = [];
  let warning = null;
  for (const m of moves) {
    const fenBefore = chess.fen();
    const legalCount = chess.moves().length;
    let mv;
    try {
      mv = chess.move(m);
    } catch {
      mv = null;
    }
    if (!mv) {
      warning = `Stopped at an illegal or unreadable move: ${typeof m === "string" ? m : JSON.stringify(m)}`;
      break;
    }
    plies.push({
      san: mv.san,
      uci: mv.from + mv.to + (mv.promotion || ""),
      from: mv.from,
      to: mv.to,
      color: mv.color,
      piece: mv.piece,
      captured: mv.captured || null,
      promotion: mv.promotion || null,
      fenBefore,
      fenAfter: chess.fen(),
      legalCount,
      moveNumber: +fenBefore.split(" ")[5],
    });
  }
  const positions = [startFen, ...plies.map((p) => p.fenAfter)];
  return { startFen, plies, positions, headers, key, source, warning };
}

/** Parses a PGN into a game. */
export function gameFromPgn(pgn, extra = {}) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  // PGN placeholder values like "?" or "????.??.??" mean "unknown".
  const headers = Object.fromEntries(Object.entries(chess.getHeaders()).filter(([, v]) => v && !/^[?.\-]*$/.test(v)));
  const startFen = headers.FEN || START_FEN;
  const moves = chess.history();
  return buildGame({ startFen, moves, headers, ...extra });
}

/** Converts a UCI move list to SAN from a given FEN (stops on illegal). */
export function uciLineToSan(fen, uciMoves, max = 12) {
  const c = new Chess(fen);
  const out = [];
  for (const u of uciMoves.slice(0, max)) {
    try {
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push({ san: mv.san, color: mv.color, moveNumber: +c.fen().split(" ")[5] - (mv.color === "b" ? 1 : 0) });
    } catch {
      break;
    }
  }
  return out;
}
