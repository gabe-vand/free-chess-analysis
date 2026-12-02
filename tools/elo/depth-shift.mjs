// How much does the quick first pass (depth 12, <= 1.5 s per position) shift the review compared
// with the full-depth result (depth 16) it is later replaced by?
//
//   node tools/elo/depth-shift.mjs [--games 1000] [--workers 4]
//
// Takes a sample of already-analysed games (data/cache.json, spread evenly over time classes and
// rating bands), re-analyses them the way the quick pass does (saved to data/d12-sample.jsonl,
// reused on later runs), and compares per player, using the CURRENT src code for both sides:
// accuracy, the error counts, and the game rating.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const url = (p) => new URL("file:///" + path.join(ROOT, p).replace(/\\/g, "/"));
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const SAVED = path.join(HERE, "data/d12-sample.jsonl");

if (!isMainThread) {
  // ---------------------------------------------------------------- worker: depth-12 analysis
  const { createRequire } = await import("module");
  const require = createRequire(import.meta.url);
  const { UciEngine } = await import(url("src/core/engine.js"));
  const { gameFromPgn } = await import(url("src/core/game.js"));
  const { evaluateGame, classifyGame } = await import(url("src/core/analyzer.js"));
  const { makeBook } = await import(url("src/core/book.js"));
  const book = makeBook(JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/openings.json"), "utf8")), fs.readFileSync(path.join(ROOT, "src/data/book.txt"), "utf8"));
  let engine;
  const sf = require("stockfish")("lite-single", (l) => engine.receive(l));
  engine = new UciEngine((c) => sf.processCommand(c));
  await engine.init({ hash: 16 });
  const r3 = (x) => Math.round(x * 1000) / 1000;
  parentPort.on("message", async (job) => {
    try {
      const game = gameFromPgn(job.pgn);
      const evals = await evaluateGame(game, engine, { depth: workerData.depth, movetime: workerData.movetime });
      const { results } = classifyGame({ ...game, headers: {} }, evals, book);
      parentPort.postMessage({
        id: job.id,
        moves: results.map((r, i) => [game.plies[i].color, r.baseCls || r.cls, r3(r.loss)]),
        evals: evals.map((e) => [e.cp ?? null, e.mate ?? null]),
      });
    } catch (e) {
      parentPort.postMessage({ id: job.id, error: String(e.message || e) });
    }
  });
  parentPort.postMessage({ ready: true });
} else {
  const N = +arg("games", 1000);
  const WORKERS = +arg("workers", 4);
  const { gameAccuracy, averageCpLoss } = await import(url("src/core/classify.js"));
  const { gameRatings } = await import(url("src/core/rating.js"));
  const { evalObjects } = await import(url("tools/elo/lab.mjs"));
  const pgn = new Map();
  for (const l of fs.readFileSync(path.join(HERE, "data/games.jsonl"), "utf8").split("\n")) if (l) { const g = JSON.parse(l); pgn.set(g.id, g.pgn); }
  const cache = JSON.parse(fs.readFileSync(path.join(HERE, "data/cache.json"), "utf8"));

  // Stratified sample: equal numbers per (time class, rating band of the game).
  const cells = new Map();
  for (const g of cache) {
    const band = Math.min(5, Math.floor(Math.max(0, (g.w + g.b) / 2 - 400) / 400));
    const k = g.tc + band;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(g);
  }
  const per = Math.ceil(N / cells.size);
  const sample = [...cells.values()].flatMap((list) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / per)) === 0).slice(0, per)).slice(0, N);

  const out = new Map();
  if (fs.existsSync(SAVED)) for (const l of fs.readFileSync(SAVED, "utf8").split("\n")) if (l) { const x = JSON.parse(l); out.set(x.id, x); }
  const queue = sample.filter((g) => !out.has(g.id));
  console.log(`${sample.length} games (${cells.size} time-class x rating cells); ${out.size} already analysed at depth 12, ${queue.length} to go`);
  if (queue.length) {
    const t0 = Date.now();
    await new Promise((done) => {
      let alive = WORKERS;
      for (let i = 0; i < WORKERS; i++) {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: { depth: 12, movetime: 1500 } });
        const next = () => (queue.length ? (({ id }) => w.postMessage({ id, pgn: pgn.get(id) }))(queue.shift()) : w.terminate());
        w.on("message", (m) => {
          if (!m.ready) {
            out.set(m.id, m);
            if (!m.error) fs.appendFileSync(SAVED, JSON.stringify(m) + "\n");
            if (out.size % 50 === 0) console.log(`  ${out.size}/${sample.length} (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
          }
          next();
        });
        w.on("exit", () => --alive === 0 && done());
      }
    });
  }

  // ---------------------------------------------------------------- compare (current src code on both sides)
  const summary = (g, moves, evalsRaw) => {
    const evals = evalObjects({ ...g, evals: evalsRaw });
    const results = moves.map((m) => ({ cls: m[1], loss: m[2] }));
    const plies = moves.map((m) => ({ color: m[0] }));
    const accuracy = gameAccuracy(plies, evals, results);
    const acpl = averageCpLoss(plies, evals, results);
    const d = { accuracy, acpl: { w: acpl.w, b: acpl.b }, moves };
    return { accuracy, moves, rating: gameRatings(d, g.tcs, { w: g.w, b: g.b }, g.result) };
  };
  const rows = [];
  for (const g of sample) {
    const q = out.get(g.id);
    if (!q || q.error) continue;
    // Same opening book on both sides: the cached (depth-16) game has the current book applied.
    const nBook = g.moves.findIndex((m) => m[1] !== "book");
    const qMoves = q.moves.map((m, i) => (i < nBook ? [m[0], "book", 0] : m));
    const A = summary(g, g.moves, g.evals), B = summary(g, qMoves, q.evals);
    for (const c of ["w", "b"]) {
      if (A.rating[c] == null || B.rating[c] == null || A.accuracy[c] == null || B.accuracy[c] == null) continue;
      const count = (moves, cls) => moves.filter((m) => m[0] === c && m[1] === cls).length;
      rows.push({
        tc: g.tc,
        acc: B.accuracy[c] - A.accuracy[c],
        gr: B.rating[c] - A.rating[c],
        blunders: count(B.moves, "blunder") - count(A.moves, "blunder"),
        mistakes: count(B.moves, "mistake") - count(A.moves, "mistake"),
        inacc: count(B.moves, "inaccuracy") - count(A.moves, "inaccuracy"),
        moves16: { b: count(A.moves, "blunder"), m: count(A.moves, "mistake"), i: count(A.moves, "inaccuracy") },
      });
    }
  }
  const stats = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const mad = s.reduce((a, b) => a + Math.abs(b), 0) / s.length;
    return { mean, mad, absP90: s.map(Math.abs).sort((a, b) => a - b)[Math.floor(0.9 * s.length)], same: s.filter((x) => x === 0).length / s.length };
  };
  const line = (label, xs, d = 1) => {
    const s = stats(xs);
    return `  ${label.padEnd(22)} mean ${(s.mean >= 0 ? "+" : "") + s.mean.toFixed(d)}   typical |shift| ${s.mad.toFixed(d)}   90% of shifts within ±${s.absP90.toFixed(d)}   unchanged ${(100 * s.same).toFixed(0)}%`;
  };
  console.log(`\n${rows.length} player-games compared (quick pass minus full depth):`);
  for (const tc of ["all", "bullet", "blitz", "rapid"]) {
    const r = tc === "all" ? rows : rows.filter((x) => x.tc === tc);
    if (!r.length) continue;
    console.log(`\n${tc} (${r.length}):`);
    console.log(line("accuracy (points)", r.map((x) => x.acc)));
    console.log(line("game rating", r.map((x) => x.gr), 0));
    console.log(line("blunders", r.map((x) => x.blunders), 2));
    console.log(line("mistakes", r.map((x) => x.mistakes), 2));
    console.log(line("inaccuracies", r.map((x) => x.inacc), 2));
  }
  const avg = (k) => rows.reduce((s, x) => s + x.moves16[k], 0) / rows.length;
  console.log(`\nfor scale, per player-game at full depth: ${avg("b").toFixed(2)} blunders, ${avg("m").toFixed(2)} mistakes, ${avg("i").toFixed(2)} inaccuracies`);
}
