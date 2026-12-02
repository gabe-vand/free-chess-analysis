// Exact ratings going into each calibration game.
//
//   node tools/elo/fetch-pre-ratings.mjs
//
// The public API reports each player's rating after a game. The rating going into a game is the
// rating after that player's previous rated game of the same time class and rules, which is in
// the same monthly archive unless the game was their first of the month. Fetches each player's
// archive for the month of the game (one request at a time) and writes
//   data/pre-ratings.jsonl  { id, c: "w"|"b", pre, prev: id of the previous game, gap: games between }
// Games that were a player's first of the month in that time class get no row (the fit falls back
// to reconstructing the pre-game rating for them). Resumable.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const OUT = path.join(DIR, "pre-ratings.jsonl");
const DONE = path.join(DIR, "fetch-pre-ratings-done.txt");
const UA = "free-chess-review-rating-calibration (open-source research script)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const games = fs.readFileSync(path.join(DIR, "games.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const wanted = new Map(); // archive key -> [{id, c, user}]
for (const g of games) {
  const d = /UTCDate "(\d+)\.(\d+)/.exec(g.pgn);
  for (const [c, p] of [["w", g.white], ["b", g.black]]) {
    const k = `${p.username.toLowerCase()}/${d[1]}/${d[2]}`;
    if (!wanted.has(k)) wanted.set(k, []);
    wanted.get(k).push({ id: g.id, c, user: p.username.toLowerCase() });
  }
}
const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, "utf8").split("\n").filter(Boolean) : []);
console.log(`${wanted.size} archives (${done.size} done)`);

let n = 0, found = 0;
for (const [key, targets] of wanted) {
  if (done.has(key)) continue;
  const [user, yy, mm] = key.split("/");
  let j;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`https://api.chess.com/pub/player/${user}/games/${yy}/${mm}`, { headers: { "User-Agent": UA } });
      if (r.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
      if (r.status === 404 || r.status === 410) { j = { games: [] }; break; }
      j = await r.json();
      break;
    } catch { await sleep(2000 * (attempt + 1)); }
  }
  if (!j) continue;
  const list = (j.games || []).filter((x) => x.rated && x.url).sort((a, b) => a.end_time - b.end_time);
  const idOf = (x) => x.url.split("/").pop();
  for (const t of targets) {
    const i = list.findIndex((x) => idOf(x) === t.id);
    if (i < 0) continue;
    const me = list[i];
    let gap = 0;
    for (let k = i - 1; k >= 0; k--) {
      const x = list[k];
      if (x.time_class !== me.time_class || x.rules !== me.rules) { gap++; continue; }
      const side = x.white.username.toLowerCase() === user ? x.white : x.black.username.toLowerCase() === user ? x.black : null;
      if (!side) break;
      fs.appendFileSync(OUT, JSON.stringify({ id: t.id, c: t.c, pre: side.rating, prev: idOf(x) }) + "\n");
      found++;
      break;
    }
  }
  fs.appendFileSync(DONE, key + "\n");
  if (++n % 250 === 0) console.log(`[${new Date().toLocaleTimeString()}] ${done.size + n}/${wanted.size} archives, ${found} pre-game ratings this run`);
}
console.log(`done: ${found} pre-game ratings this run`);
