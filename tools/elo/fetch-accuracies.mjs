// chess.com's own accuracy numbers for the calibration games, where chess.com has them.
//
//   node tools/elo/fetch-accuracies.mjs
//
// The public API's monthly archives include { accuracies: { white, black } } for games that
// have been through chess.com's Game Review. This walks the fewest archives that cover every
// game in data/games.jsonl (one request at a time, as chess.com asks) and writes:
//   data/chesscom-accuracies.jsonl  { id, white, black }    for our games that have them
//   data/reviewed-extra.jsonl       the full game object    for other reviewed games found on the way
// Resumable: archives already fetched are skipped.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const OUT = path.join(DIR, "chesscom-accuracies.jsonl");
const EXTRA = path.join(DIR, "reviewed-extra.jsonl");
const DONE = path.join(DIR, "fetch-accuracies-done.txt");
const UA = "free-chess-review-rating-calibration (open-source research script)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const games = fs.readFileSync(path.join(DIR, "games.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const ids = new Set(games.map((g) => g.id));
const archiveKeys = (g) => {
  const d = /UTCDate "(\d+)\.(\d+)/.exec(g.pgn);
  return [g.white.username, g.black.username].map((u) => `${u.toLowerCase()}/${d[1]}/${d[2]}`);
};

// Greedy set cover: archives that contain the most still-uncovered games first.
const members = new Map();
for (const g of games) for (const k of archiveKeys(g)) members.set(k, (members.get(k) || new Set()).add(g.id));
const byGame = new Map(games.map((g) => [g.id, archiveKeys(g)]));
const left = new Set(ids);
const plan = [];
while (left.size) {
  let best, bn = 0;
  for (const [k, s] of members) if (s.size > bn) { bn = s.size; best = k; }
  plan.push(best);
  for (const id of members.get(best)) { left.delete(id); for (const k of byGame.get(id)) if (k !== best) members.get(k).delete(id); }
  members.delete(best);
}

const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, "utf8").split("\n").filter(Boolean) : []);
const have = new Set(fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
const haveExtra = new Set(fs.existsSync(EXTRA) ? fs.readFileSync(EXTRA, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).url) : []);
console.log(`${plan.length} archives cover ${ids.size} games; ${done.size} already fetched; ${have.size} accuracies so far`);

let n = 0;
for (const key of plan) {
  if (done.has(key)) continue;
  let j;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`https://api.chess.com/pub/player/${key.split("/")[0]}/games/${key.split("/")[1]}/${key.split("/")[2]}`, { headers: { "User-Agent": UA } });
      if (r.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
      if (r.status === 404 || r.status === 410) { j = { games: [] }; break; }
      j = await r.json();
      break;
    } catch { await sleep(2000 * (attempt + 1)); }
  }
  if (!j) continue;
  for (const x of j.games || []) {
    if (!x.accuracies || !x.url) continue;
    const id = x.url.split("/").pop();
    if (ids.has(id)) {
      if (!have.has(id)) { have.add(id); fs.appendFileSync(OUT, JSON.stringify({ id, white: x.accuracies.white, black: x.accuracies.black }) + "\n"); }
    } else if (x.rated && x.rules === "chess" && !haveExtra.has(x.url)) {
      haveExtra.add(x.url);
      fs.appendFileSync(EXTRA, JSON.stringify(x) + "\n");
    }
  }
  fs.appendFileSync(DONE, key + "\n");
  if (++n % 100 === 0) console.log(`[${new Date().toLocaleTimeString()}] ${done.size + n}/${plan.length} archives, ${have.size} of our games have chess.com accuracies, ${haveExtra.size} extra reviewed games`);
}
console.log(`done: ${have.size} of our games have chess.com accuracies; ${haveExtra.size} extra reviewed games`);
