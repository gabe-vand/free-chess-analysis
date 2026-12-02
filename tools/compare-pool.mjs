// Dev check: does analysing a game with several engines in parallel (as the review page does)
// give the same results as one engine going through it in order?
//   node tools/compare-pool.mjs [depth] [poolSize]
// Each engine runs in its own worker thread, like the browser's Web Workers.
import { Worker, isMainThread, parentPort } from "worker_threads";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import fs from "fs";
import { UciEngine } from "../src/core/engine.js";

if (!isMainThread) {
  const require = createRequire(import.meta.url);
  let engine;
  const sf = require("stockfish")("lite-single", (line) => engine.receive(line));
  engine = new UciEngine((cmd) => sf.processCommand(cmd));
  parentPort.on("message", async (m) => {
    if (m.type === "init") await engine.init({ hash: m.hash });
    else if (m.type === "newGame") engine.newGame();
    else if (m.type === "analyze") return parentPort.postMessage({ id: m.id, res: await engine.analyze(m.fen, m.opts) });
    parentPort.postMessage({ id: m.id });
  });
} else {
  const { gameFromPgn } = await import("../src/core/game.js");
  const { evaluateGame, classifyGame, summarize, makeBook } = await import("../src/core/analyzer.js");
  const depth = +(process.argv[2] || 16);
  const poolSize = +(process.argv[3] || 6);
  const book = makeBook(
  JSON.parse(fs.readFileSync(new URL("../src/data/openings.json", import.meta.url), "utf8")),
  fs.existsSync(new URL("../src/data/book.txt", import.meta.url)) ? fs.readFileSync(new URL("../src/data/book.txt", import.meta.url), "utf8") : ""
);
  const game = gameFromPgn(`[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`);

  // An engine in a worker thread, with the same interface the analyzer expects.
  async function remoteEngine(hash) {
    const w = new Worker(fileURLToPath(import.meta.url));
    let seq = 0;
    const waiting = new Map();
    w.on("message", (m) => waiting.get(m.id)(m.res));
    const call = (msg) => new Promise((r) => { const id = ++seq; waiting.set(id, r); w.postMessage({ ...msg, id }); });
    await call({ type: "init", hash });
    return {
      newGame: () => call({ type: "newGame" }),
      analyze: (fen, opts) => call({ type: "analyze", fen, opts: { depth: opts.depth, multiPV: opts.multiPV, movetime: opts.movetime } }),
      terminate: () => w.terminate(),
    };
  }

  async function run(label, engines) {
    const t0 = Date.now();
    const evals = await evaluateGame(game, engines, { depth });
    const { results } = classifyGame(game, evals, book);
    const s = summarize(game, evals, results);
    const cls = results.map((r) => r.cls.slice(0, 2)).join(" ");
    console.log(`${label.padEnd(22)} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  accuracy W ${s.accuracy.w.toFixed(1)} B ${s.accuracy.b.toFixed(1)}  rating W ${s.rating.w} B ${s.rating.b}`);
    engines.forEach((e) => e.terminate());
    return { evals, cls: results.map((r) => r.cls) };
  }

  // --games N: compare over N collected games (tools/elo/data/games.jsonl) and report whether
  // the parallel pool is systematically different, not just differently noisy.
  const gi = process.argv.indexOf("--games");
  if (gi > 0) {
    const N = +process.argv[gi + 1];
    const all = fs.readFileSync(new URL("./elo/data/games.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean);
    const step = Math.floor(all.length / N);
    const picks = Array.from({ length: N }, (_, j) => JSON.parse(all[j * step + 7]));
    const single = await remoteEngine(32);
    const pool = await Promise.all(Array.from({ length: poolSize }, () => remoteEngine(16)));
    const d = { acc: [], acpl: [], rating: [], cls: 0, moves: 0 };
    let tSingle = 0, tPool = 0;
    for (const [j, g] of picks.entries()) {
      const gm = gameFromPgn(g.pgn);
      const sumOf = async (engines) => {
        const t0 = Date.now();
        const evals = await evaluateGame(gm, engines, { depth });
        const { results } = classifyGame(gm, evals, book);
        return { s: summarize(gm, evals, results), cls: results.map((r) => r.cls), ms: Date.now() - t0 };
      };
      const A = await sumOf([single]);
      const B = await sumOf(pool);
      tSingle += A.ms; tPool += B.ms;
      for (const c of ["w", "b"]) {
        d.acc.push(B.s.accuracy[c] - A.s.accuracy[c]);
        d.acpl.push(B.s.acpl[c] - A.s.acpl[c]);
        if (A.s.rating[c] != null && B.s.rating[c] != null) d.rating.push(B.s.rating[c] - A.s.rating[c]);
      }
      d.cls += A.cls.filter((k, i) => k !== B.cls[i]).length;
      d.moves += A.cls.length;
      process.stdout.write(`\r${j + 1}/${N} games`);
    }
    const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
    const sd = (x) => Math.sqrt(mean(x.map((v) => (v - mean(x)) ** 2)));
    const line = (name, x, unit) =>
      `${name.padEnd(9)} mean shift ${mean(x) >= 0 ? "+" : ""}${mean(x).toFixed(2)}${unit} (±${(1.96 * sd(x) / Math.sqrt(x.length)).toFixed(2)} 95% CI), typical per-player difference ${mean(x.map(Math.abs)).toFixed(2)}${unit}`;
    console.log(`\n${N} games, ${d.acc.length} player-games, depth ${depth}, pool of ${poolSize} (parallel minus single):`);
    console.log(line("accuracy", d.acc, "%"));
    console.log(line("ACPL", d.acpl, "cp"));
    console.log(line("rating", d.rating, ""));
    console.log(`classes   ${((100 * d.cls) / d.moves).toFixed(1)}% of moves classified differently`);
    console.log(`time      single ${(tSingle / 1000).toFixed(0)}s, pool ${(tPool / 1000).toFixed(0)}s (${(tSingle / tPool).toFixed(1)}x faster)`);
    process.exit(0);
  }

  const a = await run("1 engine, in order", [await remoteEngine(32)]);
  const b = await run("1 engine, again", [await remoteEngine(32)]);
  const pool = await Promise.all(Array.from({ length: poolSize }, () => remoteEngine(16)));
  const c = await run(`${poolSize} engines, parallel`, pool);
  const cmp = (x, y, label) => {
    const d = x.evals.map((e, i) => Math.abs((e.cp ?? 0) - (y.evals[i].cp ?? 0))).sort((p, q) => p - q);
    const moved = x.cls.filter((k, i) => k !== y.cls[i]).length;
    console.log(`${label}: eval difference median ${d[d.length >> 1]}cp, 90th pct ${d[Math.floor(d.length * 0.9)]}cp; ${moved}/${x.cls.length} moves classified differently`);
  };
  cmp(a, b, "single vs single (run-to-run noise)");
  cmp(a, c, "single vs parallel");
  process.exit(0);
}
