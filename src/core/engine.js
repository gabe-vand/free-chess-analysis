// Thin UCI wrapper around Stockfish. Transport-agnostic so it runs in a Web Worker
// (browser) or against the stockfish npm package (node tests).

/** Converts a side-to-move score into white's point of view. */
function toWhitePOV(score, turn) {
  if (turn === "w") return score;
  return score.mate != null ? { mate: -score.mate } : { cp: -score.cp };
}

function parseInfo(line) {
  const t = line.split(" ");
  const out = { depth: 0, multipv: 1, pv: [] };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "depth": out.depth = +t[++i]; break;
      case "multipv": out.multipv = +t[++i]; break;
      case "score":
        if (t[i + 1] === "cp") out.score = { cp: +t[i + 2] };
        else if (t[i + 1] === "mate") out.score = { mate: +t[i + 2] };
        i += 2;
        if (t[i + 1] === "lowerbound" || t[i + 1] === "upperbound") { out.bound = true; i++; }
        break;
      case "nodes": out.nodes = +t[++i]; break;
      case "pv": out.pv = t.slice(i + 1); i = t.length; break;
    }
  }
  return out;
}

export class UciEngine {
  /** @param {(cmd: string) => void} send */
  constructor(send) {
    this.send = send;
    this.handlers = new Set();
    this.queue = Promise.resolve();
  }

  /** Feed one line of engine output. */
  receive(line) {
    for (const h of [...this.handlers]) h(line);
  }

  waitFor(pred) {
    return new Promise((resolve) => {
      const h = (l) => { if (pred(l)) { this.handlers.delete(h); resolve(l); } };
      this.handlers.add(h);
    });
  }

  async init({ hash = 32 } = {}) {
    const ok = this.waitFor((l) => l === "uciok");
    this.send("uci");
    await ok;
    this.send(`setoption name Hash value ${hash}`);
    await this.ready();
  }

  async ready() {
    const p = this.waitFor((l) => l === "readyok");
    this.send("isready");
    await p;
  }

  /** Queued behind any search in progress, so it never interrupts one. */
  newGame() {
    this.queue = this.queue.then(() => this.send("ucinewgame"));
  }

  stop() {
    this.send("stop");
  }

  /**
   * Analyse one position. Searches are serialised: a new call waits for the
   * previous search to finish (call stop() first to cut it short).
   * Resolves to { lines: [{cp|mate (white POV), depth, pv}], bestmove } or null when skipped.
   */
  analyze(fen, { depth = 16, multiPV = 2, movetime, onUpdate, shouldRun } = {}) {
    const turn = fen.split(" ")[1];
    const run = async () => {
      if (shouldRun && !shouldRun()) return null;
      this.send(`setoption name MultiPV value ${multiPV}`);
      this.send(`position fen ${fen}`);
      return new Promise((resolve) => {
        const lines = [];
        const h = (l) => {
          if (l.startsWith("info") && l.includes(" pv ")) {
            const info = parseInfo(l);
            if (!info.score || info.bound) return;
            lines[info.multipv - 1] = { ...toWhitePOV(info.score, turn), depth: info.depth, pv: info.pv };
            if (onUpdate && info.multipv === Math.min(multiPV, lines.length)) onUpdate(lines.filter(Boolean));
          } else if (l.startsWith("bestmove")) {
            this.handlers.delete(h);
            const bm = l.split(" ")[1];
            resolve({ lines: lines.filter(Boolean), bestmove: bm && bm !== "(none)" ? bm : null });
          }
        };
        this.handlers.add(h);
        let go = depth ? `go depth ${depth}` : "go infinite";
        if (movetime) go += ` movetime ${movetime}`;
        this.send(go);
      });
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }
}

/** Browser: spin up Stockfish in a dedicated worker. */
export async function createWorkerEngine(workerUrl, opts, timeoutMs = 30000) {
  const worker = new Worker(workerUrl);
  const engine = new UciEngine((cmd) => worker.postMessage(cmd));
  worker.onmessage = (e) => {
    const data = typeof e.data === "string" ? e.data : String(e.data);
    for (const line of data.split("\n")) if (line) engine.receive(line.trim());
  };
  engine.worker = worker;
  engine.terminate = () => worker.terminate();
  // A worker the browser refuses to run (for example one blocked by the embedding page's
  // Cross-Origin-Embedder-Policy) only fires "error" and never answers "uci": without this the
  // start would wait forever. Fail instead, so the page can say so.
  let timer;
  const failed = new Promise((_, reject) => {
    worker.addEventListener("error", (e) => reject(new Error(e.message || "Stockfish could not start in this page")));
    timer = setTimeout(() => reject(new Error("Stockfish did not start (timed out)")), timeoutMs);
  });
  try {
    await Promise.race([engine.init(opts), failed]);
  } catch (e) {
    worker.terminate();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  return engine;
}
