// One-off preparation for the game-rating / accuracy experiments: every analysed game with the
// current opening book re-applied (the slow step: it replays each game), saved compactly so the
// experiments can run in seconds.
//
//   node tools/elo/build-cache.mjs           ->  tools/elo/data/cache.json
//   node tools/elo/build-cache.mjs --extra   ->  tools/elo/data/extra-cache.json (extra-games / extra-analyzed)
//
// Per game: id, time class, ratings after the game (as chess.com reports them) and reconstructed
// before it (Elo update with K = 16 undone), result, moves [color, class on the fixed curve,
// expected-points loss], and each position's evaluation [cp, mate] (mate 0 = checkmate on board).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gameFromPgn } from "../../src/core/game.js";
import { makeBook } from "../../src/core/book.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "..", "..", "src");
const book = makeBook(JSON.parse(fs.readFileSync(path.join(SRC, "data/openings.json"), "utf8")), fs.readFileSync(path.join(SRC, "data/book.txt"), "utf8"));
const EXTRA = process.argv.includes("--extra");
const IN_GAMES = EXTRA ? "data/extra-games.jsonl" : "data/games.jsonl";
const IN_ANALYSED = EXTRA ? "data/extra-analyzed-d16.jsonl" : "data/analyzed-d16.jsonl";
const OUT = EXTRA ? "data/extra-cache.json" : "data/cache.json";
const meta = new Map();
for (const l of fs.readFileSync(path.join(HERE, IN_GAMES), "utf8").split("\n")) if (l) { const g = JSON.parse(l); meta.set(g.id, g); }

const out = [];
for (const l of fs.readFileSync(path.join(HERE, IN_ANALYSED), "utf8").split("\n")) {
  if (!l) continue;
  const g = JSON.parse(l);
  const m = meta.get(g.id);
  if (!m || !["bullet", "blitz", "rapid"].includes(g.timeClass)) continue;
  const game = gameFromPgn(m.pgn);
  if (game.plies.length < g.moves.length) continue;
  let n = 0;
  while (n < g.moves.length && book.has(game.plies[n].fenAfter)) n++;
  const score = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result];
  const E = 1 / (1 + 10 ** ((g.black - g.white) / 400));
  const d = score == null ? 0 : 16 * (score - E);
  out.push({
    id: g.id, tc: g.timeClass, tcs: g.timeControl, result: g.result, term: g.termination,
    w: g.white, b: g.black, wPre: g.white - d, bPre: g.black + d,
    users: [m.white.username, m.black.username],
    moves: g.moves.map((mv, i) => (i < n ? [mv[0], "book", 0] : mv)),
    evals: g.evals,
    ...(EXTRA ? { extra: true } : {}),
  });
}
fs.writeFileSync(path.join(HERE, OUT), JSON.stringify(out));
console.log(`${out.length} games cached`);
