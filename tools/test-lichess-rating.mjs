// Game ratings for real Lichess games, on Lichess's own scale (converted through chess.com's), next
// to what the chess.com-scale model would say if the Lichess ratings were fed in as they are.
//   node tools/test-lichess-rating.mjs <dir containing node_modules/stockfish> [username] [games] [depth]
import { createRequire } from "module";
import { UciEngine } from "../src/core/engine.js";
import { evaluateGame, classifyGame, summarize, siteOf } from "../src/core/analyzer.js";
import { gameRatings } from "../src/core/rating.js";
import { recentLichessGames, gameFromLichessJson } from "../src/core/lichess.js";

const [, , modDir, user = "thibault", nArg = "4", depthArg = "12"] = process.argv;
const realFetch = globalThis.fetch.bind(globalThis); // the stockfish package replaces the global fetch
const require = createRequire(modDir + "/");
let engine;
const sf = require("stockfish")("lite-single", (line) => engine.receive(line));
engine = new UciEngine((cmd) => sf.processCommand(cmd));
await engine.init();
const list = await recentLichessGames(user, 20, { fetchImpl: realFetch });
for (const entry of list.slice(0, +nArg)) {
  const game = gameFromLichessJson(entry.json);
  const evals = await evaluateGame(game, engine, { depth: +depthArg });
  const { results } = classifyGame(game, evals, null);
  const sum = summarize(game, evals, results);
  const h = game.headers;
  const g = { accuracy: sum.accuracy, acpl: sum.acpl, moves: results.map((r, i) => [game.plies[i].color, r.baseCls || r.cls, r.loss]) };
  const raw = gameRatings(g, h.TimeControl, { w: +h.WhiteElo, b: +h.BlackElo }, h.Result);
  console.log(`${siteOf(game)} ${h.TimeControl} ${h.Result}  ${h.White} ${h.WhiteElo} -> ${sum.rating.w} (unconverted ${raw.w}) | ${h.Black} ${h.BlackElo} -> ${sum.rating.b} (unconverted ${raw.b})  acc ${sum.accuracy.w.toFixed(1)}/${sum.accuracy.b.toFixed(1)}`);
}
sf.terminate();
process.exit(0);
