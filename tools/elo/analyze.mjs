// Step 2 of rating calibration: run the extension's own analysis pipeline (Stockfish 19 lite,
// classifier, accuracy) over every collected game, in parallel worker threads.
//
//   node tools/elo/analyze.mjs [--workers 16] [--depth 16]
//
// Input:  tools/elo/data/games.jsonl          (from collect.mjs), or --in <file>
// Output: tools/elo/data/analyzed-d<depth>.jsonl (or --out <file>)  one line per game with raw per-move data,
//         so features/models can be changed later without re-running Stockfish.
// Resumable, and keeps picking up new games while collect.mjs is still running.

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, "data");
const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};

if (isMainThread) {
  const WORKERS = +arg("workers", Math.max(1, os.cpus().length - 4));
  const DEPTH = +arg("depth", 16);
  // --in / --out: analyse another game list (e.g. data/extra-games.jsonl) into its own file.
  const GAMES = arg("in") ? path.resolve(arg("in")) : path.join(DIR, "games.jsonl");
  const OUT = arg("out") ? path.resolve(arg("out")) : path.join(DIR, `analyzed-d${DEPTH}.jsonl`);
  const COLLECT_LOG = path.join(HERE, "collect.log");

  const done = new Set();
  if (fs.existsSync(OUT)) {
    for (const line of fs.readFileSync(OUT, "utf8").split("\n")) if (line) done.add(JSON.parse(line).id);
  }
  const queued = new Set();
  const queue = [];
  function refill() {
    if (!fs.existsSync(GAMES)) return;
    for (const line of fs.readFileSync(GAMES, "utf8").split("\n")) {
      if (!line) continue;
      const g = JSON.parse(line);
      if (done.has(g.id) || queued.has(g.id)) continue;
      queued.add(g.id);
      queue.push(g);
    }
  }
  const collectionFinished = () =>
    !!arg("in") ||
    fs.existsSync(COLLECT_LOG) && /\n(Done:|Ran out of players|No new games)/.test(fs.readFileSync(COLLECT_LOG, "utf8"));

  refill();
  console.log(`depth ${DEPTH}, ${WORKERS} workers, ${done.size} already analysed, ${queue.length} queued`);
  const started = Date.now();
  let finishedThisRun = 0;
  let failed = 0;
  let idle = 0;
  let lastLog = 0;

  const log = () => {
    const mins = (Date.now() - started) / 60000;
    const rate = finishedThisRun / Math.max(mins, 1e-9);
    const left = queue.length;
    console.log(
      `[${new Date().toLocaleTimeString()}] analysed ${done.size} (+${finishedThisRun} this run, ${failed} failed) · ` +
        `${rate.toFixed(1)} games/min · ${left} queued` +
        (rate > 0 && left ? ` · ~${(left / rate / 60).toFixed(1)} h for the current queue` : "")
    );
  };

  await new Promise((resolveAll) => {
    let alive = 0;
    const startWorker = () => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { depth: DEPTH } });
      alive++;
      const feed = () => {
        if (queue.length) return w.postMessage(queue.shift());
        // Nothing queued: wait for the collector, or finish.
        if (collectionFinished()) {
          refill();
          if (queue.length) return w.postMessage(queue.shift());
          w.terminate();
          return;
        }
        idle++;
        setTimeout(() => {
          refill();
          feed();
        }, 30000);
      };
      w.on("message", (msg) => {
        if (msg.type === "ready") return feed();
        if (msg.type === "result") {
          fs.appendFileSync(OUT, JSON.stringify(msg.result) + "\n");
          done.add(msg.result.id);
          finishedThisRun++;
        } else if (msg.type === "error") {
          failed++;
          done.add(msg.id);
          fs.appendFileSync(path.join(DIR, "analyze-errors.log"), `${msg.id}\t${msg.error}\n`);
        }
        if (Date.now() - lastLog > 60000) {
          lastLog = Date.now();
          log();
        }
        feed();
      });
      w.on("error", (e) => {
        console.error("worker crashed:", e.message);
      });
      w.on("exit", () => {
        alive--;
        if (alive === 0) resolveAll();
      });
    };
    for (let i = 0; i < WORKERS; i++) startWorker();
  });
  log();
  console.log("Analysis complete.");
} else {
  // ---------------------------------------------------------------- worker
  const { createRequire } = await import("module");
  const require = createRequire(import.meta.url);
  const src = path.join(HERE, "..", "..", "src");
  const { UciEngine } = await import(new URL("file:///" + path.join(src, "core/engine.js").replace(/\\/g, "/")));
  const { gameFromPgn } = await import(new URL("file:///" + path.join(src, "core/game.js").replace(/\\/g, "/")));
  const { evaluateGame, classifyGame, makeBook } = await import(new URL("file:///" + path.join(src, "core/analyzer.js").replace(/\\/g, "/")));
  const { gameAccuracy, averageCpLoss } = await import(new URL("file:///" + path.join(src, "core/classify.js").replace(/\\/g, "/")));
  const bookFile = path.join(src, "data/book.txt");
  const book = makeBook(JSON.parse(fs.readFileSync(path.join(src, "data/openings.json"), "utf8")), fs.existsSync(bookFile) ? fs.readFileSync(bookFile, "utf8") : "");

  let engine;
  const sf = require("stockfish")("lite-single", (line) => engine.receive(line));
  engine = new UciEngine((cmd) => sf.processCommand(cmd));
  await engine.init({ hash: 32 });

  const r3 = (x) => Math.round(x * 1000) / 1000;
  parentPort.on("message", async (g) => {
    try {
      const game = gameFromPgn(g.pgn);
      if (game.plies.length < 20) throw new Error("too short");
      const evals = await evaluateGame(game, engine, { depth: workerData.depth });
      const { results } = classifyGame(game, evals, book);
      const accuracy = gameAccuracy(game.plies, evals, results);
      const acpl = averageCpLoss(game.plies, evals, results);
      parentPort.postMessage({
        type: "result",
        result: {
          id: g.id,
          timeClass: g.timeClass,
          timeControl: g.timeControl,
          white: g.white.rating,
          black: g.black.rating,
          result: (/\[Result "([^"]+)"\]/.exec(g.pgn) || [])[1] || "*",
          // How it ended ("checkmate", "resignation", "time"...), without the winner's username.
          termination: ((/\[Termination "[^"]* by ([^"]+)"\]/.exec(g.pgn) || [])[1] || "").toLowerCase(),
          accuracy,
          acpl: { w: acpl.w, b: acpl.b },
          // Raw per-move data: colour, class, expected-points loss.
          moves: results.map((r, i) => [game.plies[i].color, r.baseCls || r.cls, r3(r.loss)]),
          // Evaluation of every position (white POV): [cp, mate].
          evals: evals.map((e) => [e.cp ?? null, e.mate ?? null]),
        },
      });
    } catch (e) {
      parentPort.postMessage({ type: "error", id: g.id, error: String(e && e.message) });
    }
  });
  parentPort.postMessage({ type: "ready" });
}
