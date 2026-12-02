// Dev harness: runs the real analysis pipeline in node against the stockfish npm package.
// Usage: node tools/test-analyze.mjs <path-to-node_modules-with-stockfish> [pgnFile] [depth]
import { createRequire } from "module";
import fs from "fs";
import { UciEngine } from "../src/core/engine.js";
import { gameFromPgn } from "../src/core/game.js";
import { evaluateGame, classifyGame, summarize, makeBook } from "../src/core/analyzer.js";

const [, , modDir, pgnFile, depthArg] = process.argv;
const require = createRequire(modDir + "/");
const OPERA = `[White "Morphy"][Black "Duke/Count"]
1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
const pgn = pgnFile ? fs.readFileSync(pgnFile, "utf8") : OPERA;
const depth = +(depthArg || 14);

let engine;
const sf = require("stockfish")("lite-single", (line) => engine.receive(line));
engine = new UciEngine((cmd) => sf.processCommand(cmd));
await engine.init();
const game = gameFromPgn(pgn);
const book = makeBook(
  JSON.parse(fs.readFileSync(new URL("../src/data/openings.json", import.meta.url), "utf8")),
  fs.existsSync(new URL("../src/data/book.txt", import.meta.url)) ? fs.readFileSync(new URL("../src/data/book.txt", import.meta.url), "utf8") : ""
);
const t0 = Date.now();
const evals = await evaluateGame(game, engine, { depth });
const { results, opening } = classifyGame(game, evals, book);
const sum = summarize(game, evals, results);
console.log(`analysed ${game.positions.length} positions in ${((Date.now() - t0) / 1000).toFixed(1)}s, opening:`, opening?.name);
results.forEach((r, i) => {
  const p = game.plies[i];
  const e = evals[i + 1];
  const ev = e.mate != null ? `M${e.mate}` : (e.cp / 100).toFixed(2);
  console.log(`${p.color === "w" ? p.moveNumber + "." : "   ..."} ${p.san.padEnd(7)} ${r.cls.padEnd(10)} loss=${r.loss.toFixed(3)} eval=${ev} best=${r.best}${r.sacrifice ? " sac=" + r.sacrifice : ""}`);
});
console.log("accuracy", sum.accuracy, "acpl", sum.acpl, "rating", sum.rating, JSON.stringify(sum.counts));
sf.terminate();
process.exit(0);
