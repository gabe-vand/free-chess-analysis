// How much does the quick first pass (depth 12, <= 1.5 s per position) shift the review compared
// with the full-depth result (depth 16) it is later replaced by?
//
//   node tools/elo/depth-shift.mjs [--games 1000] [--workers 4]
//
// Takes a sample of already-analysed games (analyzed-d16.jsonl, spread evenly over time classes
// and rating bands), re-analyses them the way the quick pass does, and compares per player:
// accuracy, the error counts, and the game rating (with the current rating model). The depth-16
// side is the stored analysis with the current opening book re-applied, as fit.mjs does.
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const url = (p) => new URL("file:///" + path.join(ROOT, p).replace(/\\/g, "/"));
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };

if (!isMainThread) {
  // ---------------------------------------------------------------- worker: depth-12 analysis
  const { createRequire } = await import("module");
  const require = createRequire(import.meta.url);
  const { UciEngine } = await import(url("src/core/engine.js"));
  const { gameFromPgn } = await import(url("src/core/game.js"));
  const { evaluateGame, classifyGame } = await import(url("src/core/analyzer.js"));
  const { gameAccuracy, averageCpLoss } = await import(url("src/core/classify.js"));
  const { makeBook } = await import(url("src/core/book.js"));
  const book = makeBook(
    JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/openings.json"), "utf8")),
    fs.readFileSync(path.join(ROOT, "src/data/book.txt"), "utf8")
  );
  let engine;
  const sf = require("stockfish")("lite-single", (l) => engine.receive(l));
  engine = new UciEngine((c) => sf.processCommand(c));
  await engine.init({ hash: 16 });
  parentPort.on("message", async (job) => {
    try {
      const game = gameFromPgn(job.pgn);
      const evals = await evaluateGame(game, engine, { depth: workerData.depth, movetime: workerData.movetime });
      const { results } = classifyGame(game, evals, book);
      const accuracy = gameAccuracy(game.plies, evals, results);
      const acpl = averageCpLoss(game.plies, evals, results);
      parentPort.postMessage({
        id: job.id,
        accuracy,
        acpl: { w: acpl.w, b: acpl.b },
        moves: results.map((r, i) => [game.plies[i].color, r.baseCls || r.cls, r.loss]),
      });
    } catch (e) {
      parentPort.postMessage({ id: job.id, error: String(e.message || e) });
    }
  });
  parentPort.postMessage({ ready: true });
} else {
  // ---------------------------------------------------------------- main
  const N = +arg("games", 1000);
  const WORKERS = +arg("workers", 4);
  const { gameFromPgn } = await import(url("src/core/game.js"));
  const { gameAccuracy, averageCpLoss, winProb } = await import(url("src/core/classify.js"));
  const { makeBook } = await import(url("src/core/book.js"));
  const { estimateGameRating } = await import(url("src/core/rating.js"));
  const book = makeBook(
    JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/openings.json"), "utf8")),
    fs.readFileSync(path.join(ROOT, "src/data/book.txt"), "utf8")
  );
  const pgn = new Map();
  for (const l of fs.readFileSync(path.join(HERE, "data/games.jsonl"), "utf8").split("\n")) if (l) { const g = JSON.parse(l); pgn.set(g.id, g.pgn); }

  // Stratified sample: equal numbers per (time class, rating band of the game).
  const analysed = fs.readFileSync(path.join(HERE, "data/analyzed-d16.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cells = new Map();
  for (const g of analysed) {
    if (!["bullet", "blitz", "rapid"].includes(g.timeClass) || !pgn.has(g.id)) continue;
    const band = Math.min(5, Math.floor(Math.max(0, (g.white + g.black) / 2 - 400) / 400));
    const k = g.timeClass + band;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(g);
  }
  const per = Math.ceil(N / cells.size);
  const sample = [...cells.values()].flatMap((list) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / per)) === 0).slice(0, per)).slice(0, N);
  console.log(`${sample.length} games (${cells.size} time-class x rating cells), ${WORKERS} workers, depth 12 / 1.5 s cap`);

  // Depth-16 side: stored analysis with the current book re-applied (same as fit.mjs).
  function depth16(g) {
    const game = gameFromPgn(pgn.get(g.id));
    let n = 0;
    while (n < g.moves.length && book.has(game.plies[n].fenAfter)) n++;
    const moves = g.moves.map((m, i) => (i < n ? [m[0], "book", 0] : m));
    const evals = g.evals.map(([cp, mate]) => (mate === 0 ? { mate: 0, wp: g.result === "1-0" ? 1 : g.result === "0-1" ? 0 : 0.5 } : (() => { const e = { cp, mate }; e.wp = winProb(e); return e; })()));
    const results = moves.map((m) => ({ cls: m[1], loss: m[2] }));
    const plies = moves.map((m) => ({ color: m[0] }));
    const acpl = averageCpLoss(plies, evals, results);
    return { accuracy: gameAccuracy(plies, evals, results), acpl: { w: acpl.w, b: acpl.b }, moves };
  }

  const queue = sample.slice();
  const out = new Map();
  const t0 = Date.now();
  await new Promise((done) => {
    let alive = WORKERS;
    for (let i = 0; i < WORKERS; i++) {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { depth: 12, movetime: 1500 } });
      const next = () => (queue.length ? w.postMessage({ id: queue[0].id, pgn: pgn.get(queue.shift().id) }) : w.terminate());
      w.on("message", (m) => {
        if (!m.ready) {
          out.set(m.id, m);
          if (out.size % 50 === 0) console.log(`  ${out.size}/${sample.length} (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
        }
        next();
      });
      w.on("exit", () => --alive === 0 && done());
    }
  });

  // ---------------------------------------------------------------- compare
  const rows = [];
  for (const g of sample) {
    const q = out.get(g.id);
    if (!q || q.error) continue;
    const d = depth16(g);
    for (const c of ["w", "b"]) {
      const rating = c === "w" ? g.white : g.black;
      const count = (moves, cls) => moves.filter((m) => m[0] === c && m[1] === cls).length;
      const gr16 = estimateGameRating(d, c, g.timeControl, rating);
      const gr12 = estimateGameRating(q, c, g.timeControl, rating);
      if (gr16 == null || gr12 == null || d.accuracy[c] == null || q.accuracy[c] == null) continue;
      rows.push({
        tc: g.timeClass,
        acc: q.accuracy[c] - d.accuracy[c],
        gr: gr12 - gr16,
        blunders: count(q.moves, "blunder") - count(d.moves, "blunder"),
        mistakes: count(q.moves, "mistake") - count(d.moves, "mistake"),
        inacc: count(q.moves, "inaccuracy") - count(d.moves, "inaccuracy"),
        moves16: { b: count(d.moves, "blunder"), m: count(d.moves, "mistake"), i: count(d.moves, "inaccuracy") },
      });
    }
  }
  const stats = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const mad = s.reduce((a, b) => a + Math.abs(b), 0) / s.length;
    const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { mean, mad, p10: q(0.1), p50: q(0.5), p90: q(0.9), absP90: s.map(Math.abs).sort((a, b) => a - b)[Math.floor(0.9 * s.length)], same: s.filter((x) => x === 0).length / s.length };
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
  console.log(`time: ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}
