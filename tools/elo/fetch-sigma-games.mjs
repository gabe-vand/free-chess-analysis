// Games for measuring per-game "form" (sigma): rated games with a sizeable rating gap, with the
// EXACT rating going into the game for both players (each from that player's previous game of the
// same time class). No engine analysis is needed: only pre-game ratings and results.
//
//   node tools/elo/fetch-sigma-games.mjs [--target 6000]
//   -> data/sigma-games.jsonl  { id, tc, a, b, s }   (a = white's pre-game rating, s = white's score)
//
// Walks the monthly archives of players in data/games.jsonl (one request at a time), picks games
// where the archive owner's pre-game rating is known and the gap to the opponent is >= 150 (a
// large gap says much more about sigma than an even pairing), then fetches the opponent's archive
// for their exact pre-game rating. Resumable.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const OUT = path.join(DIR, "sigma-games.jsonl");
const DONE = path.join(DIR, "fetch-sigma-done.txt");
const UA = "free-chess-review-rating-calibration (open-source research script)";
const TCS = ["bullet", "blitz", "rapid"];
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const TARGET = +arg("target", 6000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function archive(user, yy, mm) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`https://api.chess.com/pub/player/${user}/games/${yy}/${mm}`, { headers: { "User-Agent": UA } });
      if (r.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
      if (r.status === 404 || r.status === 410) return [];
      return ((await r.json()).games || []).filter((x) => x.rated && x.url && x.rules === "chess").sort((a, b) => a.end_time - b.end_time);
    } catch { await sleep(2000 * (attempt + 1)); }
  }
  return null;
}
const idOf = (x) => x.url.split("/").pop();
const sideOf = (x, user) => (x.white.username.toLowerCase() === user ? "white" : x.black.username.toLowerCase() === user ? "black" : null);
/** The user's rating going into games[i]: their rating after their previous game of that time class. */
function preRating(list, i, user) {
  for (let k = i - 1; k >= 0; k--) {
    if (list[k].time_class !== list[i].time_class) continue;
    const s = sideOf(list[k], user);
    return s ? list[k][s].rating : null;
  }
  return null;
}

const owners = new Set();
for (const l of fs.readFileSync(path.join(DIR, "games.jsonl"), "utf8").split("\n")) {
  if (!l) continue;
  const g = JSON.parse(l);
  const d = /UTCDate "(\d+)\.(\d+)/.exec(g.pgn);
  owners.add(`${g.white.username.toLowerCase()}/${d[1]}/${d[2]}`);
}
const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, "utf8").split("\n").filter(Boolean) : []);
const have = new Set(fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
console.log(`${owners.size} owner archives (${done.size} done), ${have.size} games so far`);

let requests = 0;
for (const key of owners) {
  if (have.size >= TARGET) break;
  if (done.has(key)) continue;
  const [user, yy, mm] = key.split("/");
  const list = await archive(user, yy, mm);
  requests++;
  if (!list) continue;
  // Up to 2 candidates per archive, largest gaps first.
  const cands = [];
  list.forEach((x, i) => {
    if (!TCS.includes(x.time_class) || have.has(idOf(x))) return;
    const me = sideOf(x, user);
    if (!me) return;
    const pre = preRating(list, i, user);
    const opp = me === "white" ? "black" : "white";
    if (pre == null || Math.abs(pre - x[opp].rating) < 150) return;
    cands.push({ x, me, opp, pre, gap: Math.abs(pre - x[opp].rating) });
  });
  cands.sort((a, b) => b.gap - a.gap);
  for (const c of cands.slice(0, 2)) {
    const ou = c.x[c.opp].username.toLowerCase();
    const olist = await archive(ou, yy, mm);
    requests++;
    if (!olist) continue;
    const j = olist.findIndex((y) => idOf(y) === idOf(c.x));
    if (j < 0) continue;
    const opre = preRating(olist, j, ou);
    if (opre == null) continue;
    const res = c.x.white.result === "win" ? 1 : c.x.black.result === "win" ? 0 : 0.5;
    const a = c.me === "white" ? c.pre : opre, b = c.me === "white" ? opre : c.pre;
    fs.appendFileSync(OUT, JSON.stringify({ id: idOf(c.x), tc: c.x.time_class, a, b, s: res }) + "\n");
    have.add(idOf(c.x));
  }
  fs.appendFileSync(DONE, key + "\n");
  if (requests % 200 < 3) console.log(`[${new Date().toLocaleTimeString()}] ${requests} requests, ${have.size} games`);
}
console.log(`done: ${have.size} games`);
