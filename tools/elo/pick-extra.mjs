// A balanced sample of the extra reviewed games found by fetch-accuracies.mjs, in games.jsonl's
// format, for a second analysis run (more accuracy ground truth, more rating data).
//
//   node tools/elo/pick-extra.mjs [--target 3000]
//   -> data/extra-games.jsonl, data/extra-accuracies.jsonl
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const TARGET = +arg("target", 3000);
const have = new Set(fs.readFileSync(path.join(DIR, "games.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id));
const TCS = ["bullet", "blitz", "rapid"];
const band = (r) => Math.max(0, Math.min(11, Math.floor((r - 400) / 200)));
const cells = new Map();
const seen = new Set();
for (const l of fs.readFileSync(path.join(DIR, "reviewed-extra.jsonl"), "utf8").split("\n")) {
  if (!l) continue;
  const x = JSON.parse(l);
  const id = x.url.split("/").pop();
  if (have.has(id) || seen.has(id) || !TCS.includes(x.time_class) || x.rules !== "chess" || !x.rated || !x.pgn) continue;
  if (x.accuracies?.white == null || x.accuracies?.black == null) continue;
  if ((x.pgn.match(/\d+\.\s/g) || []).length < 12) continue; // at least ~12 moves
  seen.add(id);
  const k = `${x.time_class}:${band((x.white.rating + x.black.rating) / 2)}`;
  if (!cells.has(k)) cells.set(k, []);
  cells.get(k).push(x);
}
// Round-robin over cells, at most 2 games per player, so no cell or player dominates.
const per = new Map();
const out = [];
const lists = [...cells.values()].map((l) => l.sort((a, b) => (a.url < b.url ? -1 : 1)));
for (let i = 0; out.length < TARGET; i++) {
  let added = false;
  for (const l of lists) {
    if (out.length >= TARGET) break;
    while (l.length) {
      const x = l.shift();
      const u = [x.white.username, x.black.username].map((s) => s.toLowerCase());
      if (u.some((s) => (per.get(s) || 0) >= 2)) continue;
      u.forEach((s) => per.set(s, (per.get(s) || 0) + 1));
      out.push(x);
      added = true;
      break;
    }
  }
  if (!added) break;
}
fs.writeFileSync(path.join(DIR, "extra-games.jsonl"), out.map((x) => JSON.stringify({
  id: x.url.split("/").pop(), url: x.url, timeClass: x.time_class, timeControl: x.time_control,
  white: { username: x.white.username, rating: x.white.rating }, black: { username: x.black.username, rating: x.black.rating }, pgn: x.pgn,
})).join("\n") + "\n");
fs.writeFileSync(path.join(DIR, "extra-accuracies.jsonl"), out.map((x) => JSON.stringify({ id: x.url.split("/").pop(), white: x.accuracies.white, black: x.accuracies.black })).join("\n") + "\n");
const count = {};
for (const x of out) { const k = `${x.time_class}:${band((x.white.rating + x.black.rating) / 2)}`; count[k] = (count[k] || 0) + 1; }
console.log(`${out.length} games picked from ${seen.size} candidates in ${cells.size} cells`);
console.log(Object.entries(count).sort().map(([k, v]) => `${k}=${v}`).join(" "));
