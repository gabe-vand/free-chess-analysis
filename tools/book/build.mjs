// Step 2 of building the opening book: count how many strong players' games reach each opening
// position, and keep the positions reached often enough to count as "book".
//
//   node tools/book/build.mjs [--min-games 30] [--write]
//
// Input: tools/book/data/openings.txt (from extract.py: SAN moves, one game per line).
// Positions are keyed exactly as the extension keys them (the first four FEN fields, via the same
// chess.js), then stored as 48-bit hashes in src/data/book.txt (12 hex characters each, no
// separators) to keep the file small. The extension treats a move as book while every move so
// far has led to a named opening position or to one of these.
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";
import { Chess } from "../../src/lib/chess.js";
import { bookKey, bookHash } from "../../src/core/book.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const MIN_GAMES = +arg("min-games", 30);
const WRITE = process.argv.includes("--write");
const SRC = path.join(HERE, "data", "openings.txt");

const counts = new Map();
let games = 0;
const rl = readline.createInterface({ input: fs.createReadStream(SRC, "utf8"), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line) continue;
  games++;
  const c = new Chess();
  const seen = new Set();
  for (const san of line.split(" ")) {
    try {
      c.move(san);
    } catch {
      break;
    }
    const key = bookKey(c.fen());
    if (seen.has(key)) continue; // count each position once per game
    seen.add(key);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  if (games % 100000 === 0) console.log(`${games} games, ${counts.size} positions`);
}
console.log(`${games} games, ${counts.size} distinct positions`);
for (const n of [5, 10, 20, 30, 50, 100]) {
  let k = 0;
  for (const v of counts.values()) if (v >= n) k++;
  console.log(`  reached in >= ${String(n).padStart(3)} games: ${k} positions (${((k * 12) / 1e6).toFixed(2)} MB)`);
}

// Spot checks: how often the positions of a few known lines were reached.
const LINES = {
  "Owen Defence (Arifars vs GothamChess)": "e4 b6 Nc3 Bb7 d4 e6 a3 Nf6 Bd3",
  "Petrov, Stafford Gambit": "e4 e5 Nf3 Nf6 Nxe5 Nc6 Nxc6 dxc6 d3 Bc5",
  "Scandinavian, Mieses-Kotroc": "e4 d5 exd5 Qxd5 Nc3 Qd8 d4 Nf6 Nf3 e6",
};
for (const [name, line] of Object.entries(LINES)) {
  const c = new Chess();
  const out = line.split(" ").map((san) => {
    c.move(san);
    return `${san}:${counts.get(bookKey(c.fen())) || 0}`;
  });
  console.log(`  ${name}: ${out.join("  ")}`);
}

if (WRITE) {
  const hashes = [];
  for (const [key, v] of counts) if (v >= MIN_GAMES) hashes.push(bookHash(key));
  hashes.sort();
  fs.writeFileSync(path.join(HERE, "..", "..", "src", "data", "book.txt"), hashes.join(""));
  console.log(`\nWrote src/data/book.txt: ${hashes.length} positions reached in >= ${MIN_GAMES} games`);
}
