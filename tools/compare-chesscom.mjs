// Dev experiment: our move classifications vs chess.com's, across eval -> expected-points curves.
//   node tools/compare-chesscom.mjs [depth]
//
// Ground truth, read by hand from chess.com:
//  - Arifars vs GothamChess (1 min, ~2900-3050): every move's label, from its Game Review.
//  - Two of gadev728's 1-min games (~900): the counts chess.com's game-over summary shows for
//    gadev728 (that summary uses chess.com's faster analysis and lists only some classes).
//
// Three ways of running the real classifier (src/core):
//   "all rules k"  every rule on an expected-points curve of slope k per pawn (fixed curve: 0.368)
//   "EP-only k"    special labels on the fixed curve, Excellent..Blunder on slope k
//   "SHIPPED"      the extension as it is: EP-only, with k from each player's rating in the game
// Engine evaluations are cached in tools/elo/data (git-ignored) so re-runs take seconds.
import { createRequire } from "module";
import fs from "fs";
import { UciEngine } from "../src/core/engine.js";
import { fetchGame } from "../src/core/chesscom.js";
import { evaluateGame, classifyGame, makeBook } from "../src/core/analyzer.js";
import { BASE_SLOPE } from "../src/core/classify.js";

const B = "book", BE = "best", EX = "excellent", G = "good", M = "mistake";
const GAMES = [
  {
    name: "Arifars vs GothamChess",
    ref: { type: "live", id: "8bfd7767-ee04-11f1-b05b-bfb79101000f" },
    labels: [B, B, B, B, B, B, B, BE, EX, M, BE, G, BE, BE, BE, EX, EX, BE, M, M, BE, M, BE, EX, BE, BE, BE, G, BE, BE, BE, G,
      "brilliant", BE, BE, BE, EX, M, M, "brilliant", BE, BE, BE, BE, BE, BE, BE, BE, M, "great", M, BE, BE, EX, M, EX],
  },
  { name: "gadev728 vs rob_sh", ref: { type: "live", id: "188504545770" }, color: "w", counts: { great: 1, best: 7, excellent: 4 } },
  { name: "davidenko10 vs gadev728", ref: { type: "live", id: "188506428924" }, color: "b", counts: { best: 9, excellent: 3, good: 6 } },
];
const KS = [BASE_SLOPE, 0.6, 0.8, 1.0, 1.2];

const depth = +(process.argv[2] || 18);
for (const g of GAMES) g.game = await fetchGame(g.ref); // before Stockfish replaces the global fetch
const book = makeBook(
  JSON.parse(fs.readFileSync(new URL("../src/data/openings.json", import.meta.url), "utf8")),
  fs.existsSync(new URL("../src/data/book.txt", import.meta.url)) ? fs.readFileSync(new URL("../src/data/book.txt", import.meta.url), "utf8") : ""
);
const CACHE = new URL(`./elo/data/chesscom-compare-d${depth}.json`, import.meta.url);
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, "utf8")) : {};
if (GAMES.some((g) => !cache[g.ref.id])) {
  const require = createRequire(import.meta.url);
  let engine;
  const sf = require("stockfish")("lite-single", (l) => engine.receive(l));
  engine = new UciEngine((c) => sf.processCommand(c));
  await engine.init({ hash: 32 });
  for (const g of GAMES) if (!cache[g.ref.id]) cache[g.ref.id] = await evaluateGame(g.game, engine, { depth });
  fs.writeFileSync(CACHE, JSON.stringify(cache));
}
for (const g of GAMES) g.evals = cache[g.ref.id];

const wpOf = (e, k) => (e.mate != null ? (e.mate > 0 || (e.mate === 0 && e.wp === 1) ? 1 : 0) : 1 / (1 + Math.exp((-k * e.cp) / 100)));
const withCurve = (evals, k) =>
  evals.map((e) => (e.terminal ? e : { ...e, wp: wpOf(e, k), lines: (e.lines || []).map((l) => ({ ...l, wp: wpOf(l, k) })) }));
const eloFor = (k) => Math.round(1200 + (1400 * (k - BASE_SLOPE)) / (0.8 - BASE_SLOPE)); // inverse of ratingSlope

const runs = [
  ...KS.map((k) => ({ label: `all rules k=${k.toFixed(3)}`, run: (g) => classifyGame({ ...g.game, headers: {} }, withCurve(g.evals, k), book) })),
  ...[0.6, 0.8].map((k) => ({
    label: `EP-only   k=${k.toFixed(3)}`,
    run: (g) => classifyGame({ ...g.game, headers: { WhiteElo: eloFor(k), BlackElo: eloFor(k) } }, g.evals, book),
  })),
  { label: "SHIPPED (k from ratings)", run: (g) => classifyGame(g.game, g.evals, book) },
];

for (const g of GAMES) {
  const h = g.game.headers;
  console.log(`\n${g.name} (${g.game.plies.length} plies, depth ${depth}, ratings ${h.WhiteElo}/${h.BlackElo})`);
  for (const { label, run } of runs) {
    const { results } = run(g);
    if (g.labels) {
      const all = results.filter((r, i) => r.cls === g.labels[i]).length;
      const loss = results.map((r, i) => i).filter((i) => ![B, "brilliant", "great"].includes(g.labels[i]));
      const lossAgree = loss.filter((i) => results[i].cls === g.labels[i]).length;
      console.log(`  ${label.padEnd(26)} all labels ${all}/${results.length}   loss-based ${lossAgree}/${loss.length}`);
    } else {
      const mine = results.filter((r, i) => g.game.plies[i].color === g.color);
      const count = (c) => mine.filter((r) => r.cls === c).length;
      const parts = Object.entries(g.counts).map(([c, n]) => `${c} ${count(c)} (cc ${n})`);
      const off = Object.entries(g.counts).reduce((s, [c, n]) => s + Math.abs(count(c) - n), 0);
      const rest = ["good", "inaccuracy", "mistake", "blunder"].filter((c) => !(c in g.counts)).map((c) => `${c} ${count(c)}`).join(", ");
      console.log(`  ${label.padEnd(26)} ${parts.join(", ")}  off ${off}  [${rest}]`);
    }
  }
}

const g0 = GAMES[0];
const { results } = classifyGame(g0.game, g0.evals, book);
console.log("\nlabels that still differ in the fully labelled game (SHIPPED):");
results.forEach((r, i) => {
  if (r.cls !== g0.labels[i]) console.log(`  ${String(i + 1).padStart(2)} ${g0.game.plies[i].san.padEnd(7)} chess.com ${g0.labels[i].padEnd(10)} ours ${r.cls}`);
});
process.exit(0);
