// Builds src/data/openings.json: { "<epd>": ["ECO", "Name"] } from lichess chess-openings TSVs (CC0).
// Usage: node tools/build-openings.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Chess } from "../src/lib/chess.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(root, "openings-src");
const out = {};
for (const f of fs.readdirSync(srcDir).filter(f => f.endsWith(".tsv")).sort()) {
  const lines = fs.readFileSync(path.join(srcDir, f), "utf8").split(/\r?\n/).slice(1);
  for (const line of lines) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split("\t");
    const c = new Chess();
    const sans = pgn.replace(/\d+\.(\.\.)?/g, " ").trim().split(/\s+/);
    for (let i = 0; i < sans.length; i++) {
      c.move(sans[i]);
      const epd = c.fen().split(" ").slice(0, 4).join(" ");
      // Every intermediate position is "book"; the final one gets this line's name.
      if (i === sans.length - 1) out[epd] = [eco, name];
      else if (!(epd in out)) out[epd] = 0;
    }
  }
}
fs.writeFileSync(path.join(root, "..", "src", "data", "openings.json"), JSON.stringify(out));
console.log("positions:", Object.keys(out).length);
