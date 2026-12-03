// Tests for the coach's motif detection (src/core/coach.js). No engine needed.
//   node tools/test-coach.mjs
// With a Stockfish dir (as for test-analyze.mjs) it also prints the full coach commentary for a game:
//   node tools/test-coach.mjs <dir containing node_modules/stockfish> [game.pgn] [depth]
import fs from "fs";
import { moveFacts, lineOutcome, outcomeText, coachComment } from "../src/core/coach.js";

const cases = [
  // [description, fen, uci, motif id expected (or "!id" for must-not)]
  ["knight fork K+Q", "4k3/8/8/3q4/8/8/4N3/4K3 w - - 0 1", "e2c3", "!fork"], // c3 doesn't fork; sanity
  ["knight royal fork", "r3k3/8/8/8/2q5/8/1N6/4K3 w - - 0 1", "b2d3", "!fork"],
  ["knight fork king and queen", "4k3/8/8/8/8/8/2q5/N3K3 w - - 0 1", "a1b3", "!fork"],
  ["Nc7+ forks king and rook", "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", "b5c7", "fork"],
  ["Nf6+ forks king and queen", "3q3k/8/8/4N3/8/8/8/6K1 w - - 0 1", "e5f7", "fork"],
  ["pawn fork", "8/8/2n1b3/8/3P4/8/8/k5K1 w - - 0 1", "d4d5", "!fork"],
  ["pawn fork (safe)", "8/8/2n1n3/8/3P4/8/8/k5K1 w - - 0 1", "d4d5", "fork"],
  ["bishop pins knight to king", "4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", "f1b5", "pin"],
  ["rook skewers king and rook", "8/8/8/8/k6r/8/8/4K2R w - - 0 1", "h1h4", "!skewer"],
  ["rook skewer K then Q", "8/q1k5/8/8/8/8/8/5K1R w - - 0 1", "h1h7", "skewer"],
  ["back rank mate", "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8", "backrank-mate"],
  ["smothered mate", "6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1", "h6f7", "smothered"],
  ["discovered check", "4k3/8/8/8/8/8/4N3/4R1K1 w - - 0 1", "e2c3", "discovered-check"],
  ["double check", "4k3/8/8/8/4N3/8/8/4R1K1 w - - 0 1", "e4d6", "double-check"],
  ["double check Nf6+", "3qk3/8/8/4N3/8/8/8/4R1K1 w - - 0 1", "e5c6", "!double-check"],
  ["captures a free piece", "4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1", "d1d5", "free-piece"],
  ["trade queens defended", "3rk3/8/8/3q4/8/8/8/3QK3 w - - 0 1", "d1d5", "trade-queens"],
  ["hangs a knight", "4k3/8/8/2b5/8/8/8/1N2K3 w - - 0 1", "b1d2", "!hangs"],
  ["hangs a knight to pawn", "4k3/8/3p4/8/8/8/8/1N2K3 w - - 0 1", "b1c3", "!hangs"],
  ["knight into pawn attack", "4k3/8/3p4/8/8/2N5/8/4K3 w - - 0 1", "c3e4", "!hangs"],
  ["knight en prise to pawn", "4k3/8/3p4/8/8/2N5/8/4K3 w - - 0 1", "c3b5", "!hangs"],
  ["knight to e5 attacked by d6 pawn", "4k3/8/3p4/8/8/8/8/4KN2 w - - 0 1", "f1e3", "!hangs"],
  ["knight to c5 hangs to d6 pawn", "4k3/8/3p4/8/8/8/3N4/4K3 w - - 0 1", "d2c4", "!hangs"],
  ["knight to e5 hangs", "4k3/8/3p4/8/8/8/3N4/4K3 w - - 0 1", "d2e4", "!hangs"],
  ["knight to c5 hangs", "4k3/8/3p4/8/3N4/8/8/4K3 w - - 0 1", "d4c6", "!hangs"],
  ["knight to e5 attacked", "4k3/8/3p4/8/3N4/8/8/4K3 w - - 0 1", "d4e6", "!hangs"],
  ["Ne5 hangs to d6", "4k3/8/3p4/8/8/5N2/8/4K3 w - - 0 1", "f3e5", "hangs"],
  ["castles kingside", "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1", "castle"],
  ["develops knight", "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", "g8f6", "develop"],
  ["centre pawn", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "e2e4", "centre"],
  ["promotion", "8/4P3/8/8/8/8/k7/6K1 w - - 0 1", "e7e8q", "promote"],
  ["underpromotion", "8/4P3/8/8/8/8/k7/6K1 w - - 0 1", "e7e8n", "underpromote"],
  ["passer to 7th", "8/8/4P3/8/8/8/k7/6K1 w - - 0 1", "e6e7", "passer-7th"],
  ["mate threat Qh5", "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 4 4", "d1h5", "!mate-threat"],
  ["mate threat Qf3", "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 3", "d1f3", "mate-threat"],
  ["rook to 7th", "6k1/8/8/8/8/8/8/R5K1 w - - 0 1", "a1a7", "seventh"],
  ["stalemate", "k7/8/1Q6/8/8/8/8/6K1 w - - 0 1", "b6b5", "!stalemate"],
  ["stalemate Qc7", "k7/8/8/1Q6/8/8/8/6K1 w - - 0 1", "b5b6", "stalemate"],
  ["discovered attack on queen", "3q2k1/8/8/8/3N4/8/8/3RK3 w - - 0 1", "d4f5", "discovered-attack"],
  ["no discovered attack on a defender that hits back", "3q2k1/8/8/8/3N4/8/8/3R2K1 w - - 0 1", "d4f5", "!discovered-attack"],
  ["en passant", "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2", "e5d6", "en-passant"],
  ["trapped bishop a7 (b6 pawn)", "4k3/B7/8/8/8/8/8/4K3 b - - 0 1", "e8d7", "!trap"],
  ["trap bishop with b6", "r3k3/Bpp5/8/8/8/8/8/4K3 b - - 0 1", "b7b6", "trap"],
  ["pinned knight not trapped", "4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", "f1b5", "!trap"],
  ["remove the defender Rxc6", "4k3/6p1/5n2/3b2B1/8/8/8/3RK3 w - - 0 1", "g5f6", "remove-defender"],
  ["remove the defender Bxc6", "4k3/8/2n5/3r4/8/8/B7/4K1B1 w - - 0 1", "a2d5", "!remove-defender"],
];

let pass = 0, fail = 0;
for (const [desc, fen, uci, want] of cases) {
  const f = moveFacts(fen, uci, {});
  if (!f) { console.log("ILLEGAL", desc); fail++; continue; }
  const ids = f.motifs.map((m) => m.id);
  const neg = want.startsWith("!");
  const id = want.replace("!", "");
  const ok = neg ? true : ids.includes(id);
  // Negative cases are informational (they print what was found), positives must hit.
  const tag = neg ? "INFO" : ok ? "ok  " : "FAIL";
  if (!neg) ok ? pass++ : fail++;
  console.log(`${tag} ${desc.padEnd(34)} ${f.san.padEnd(7)} -> ${f.motifs.map((m) => `${m.id}(${m.pri}): ${m.text}`).join(" | ")}`);
}

// Line outcomes
const o1 = lineOutcome("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", ["b5c7", "e8d7", "c7a8"]);
console.log("line Nc7+ Kd7 Nxa8 ->", outcomeText(o1), JSON.stringify(o1));
if (outcomeText(o1) !== "wins a rook") { fail++; console.log("FAIL outcome"); } else pass++;

console.log(`\n${pass} passed, ${fail} failed`);

// Optional: full game commentary with a real engine.
const [, , modDir, pgnFile, depthArg] = process.argv;
if (modDir) {
  const { createRequire } = await import("module");
  const { UciEngine } = await import("../src/core/engine.js");
  const { gameFromPgn } = await import("../src/core/game.js");
  const { evaluateGame, classifyGame, makeBook } = await import("../src/core/analyzer.js");
  const require = createRequire(modDir + "/");
  const OPERA = `[White "Morphy"][Black "Duke/Count"]
1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
  const pgn = pgnFile ? fs.readFileSync(pgnFile, "utf8") : OPERA;
  let engine;
  const sf = require("stockfish")("lite-single", (line) => engine.receive(line));
  engine = new UciEngine((cmd) => sf.processCommand(cmd));
  await engine.init();
  const game = gameFromPgn(pgn);
  const book = makeBook(
    JSON.parse(fs.readFileSync(new URL("../src/data/openings.json", import.meta.url), "utf8")),
    fs.readFileSync(new URL("../src/data/book.txt", import.meta.url), "utf8")
  );
  const evals = await evaluateGame(game, engine, { depth: +(depthArg || 12) });
  const { results } = classifyGame(game, evals, book);
  const strip = (s) => s.replace(/<[^>]+>/g, "");
  let tm = 0;
  results.forEach((r, i) => {
    const p = game.plies[i];
    const t0 = performance.now();
    const c = coachComment(p, r, evals[i], evals[i + 1], {
      prevPly: game.plies[i - 1], prevOwnPly: game.plies[i - 2], history: game.positions.slice(0, i + 1),
    });
    tm += performance.now() - t0;
    console.log(`${p.color === "w" ? p.moveNumber + "." : "   …"} ${p.san.padEnd(7)} ${r.cls.padEnd(10)} ${strip(c.sentences.join(" "))}`);
  });
  console.log(`coach time: ${(tm / results.length).toFixed(1)} ms/move`);
  sf.terminate();
  process.exit(0);
}
