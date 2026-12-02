// Step 1 of rating calibration: collect rated chess.com games, balanced across rating bands
// and time controls, from chess.com's public API (https://www.chess.com/news/view/published-data-api).
//
//   node tools/elo/collect.mjs [--target 10000]
//
// Output (gitignored, contains public usernames): tools/elo/data/games.jsonl
// Resumable: re-running continues where it left off.
//
// Sampling: seed players from country lists + titled-player lists, then "snowball" through
// opponents, always expanding the player whose (time class, rating band) cell is least full.
// Requests are made one at a time, as chess.com asks of API clients.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const GAMES = path.join(DIR, "games.jsonl");
const STATE = path.join(DIR, "collect-state.json");
const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const TARGET = +arg("target", 10000);
const MAX_PER_PLAYER = 4;
const TIME_CLASSES = ["bullet", "blitz", "rapid"];
const BANDS = 12; // <600, 600-799, ..., 2400-2599, >=2600
const band = (r) => Math.max(0, Math.min(BANDS - 1, Math.floor((r - 400) / 200)));
const QUOTA = Math.ceil(TARGET / (TIME_CLASSES.length * BANDS));
const COUNTRIES = "IN GB DE FR BR PH CA AU ES IT NL PL RU TR ID MX AR NZ ZA NG EG IR PK UA SE NO VN CO".split(" ");
const TITLES = ["GM", "IM", "FM", "WGM", "WIM", "CM", "NM"];
const UA = "free-chess-review-rating-calibration (open-source research script)";

fs.mkdirSync(DIR, { recursive: true });

// ---------------------------------------------------------------- state
const state = fs.existsSync(STATE)
  ? JSON.parse(fs.readFileSync(STATE, "utf8"))
  : { seeds: [], seen: [], candidates: {}, requests: 0 };
const seen = new Set(state.seen);
const haveGames = new Set();
const fill = {}; // "blitz:5" -> count
const perPlayer = {};
if (fs.existsSync(GAMES)) {
  for (const line of fs.readFileSync(GAMES, "utf8").split("\n")) {
    if (!line) continue;
    const g = JSON.parse(line);
    haveGames.add(g.id);
    const k = `${g.timeClass}:${band((g.white.rating + g.black.rating) / 2)}`;
    fill[k] = (fill[k] || 0) + 1;
    for (const p of [g.white.username, g.black.username]) perPlayer[p] = (perPlayer[p] || 0) + 1;
  }
}
const total = () => haveGames.size;
function saveState() {
  state.seen = [...seen];
  fs.writeFileSync(STATE, JSON.stringify(state));
}

// ---------------------------------------------------------------- http
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    state.requests++;
    let res;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    } catch {
      await sleep(5000);
      continue;
    }
    if (res.status === 429) {
      console.log("  rate limited; waiting 60s");
      await sleep(60000);
      continue;
    }
    if (res.status >= 500) {
      await sleep(10000);
      continue;
    }
    await sleep(120); // be gentle: strictly serial with a small gap
    if (!res.ok) return null;
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------- seeds
async function loadSeeds() {
  if (state.seeds.length) return;
  console.log("Loading seed players…");
  const seeds = new Set();
  for (const t of TITLES) {
    const j = await get(`https://api.chess.com/pub/titled/${t}`);
    (j?.players || []).forEach((p) => seeds.add(p));
  }
  for (const c of COUNTRIES) {
    const j = await get(`https://api.chess.com/pub/country/${c}/players`);
    const list = j?.players || [];
    for (let i = 0; i < 400 && list.length; i++) seeds.add(list[Math.floor(Math.random() * list.length)]);
  }
  state.seeds = [...seeds].sort(() => Math.random() - 0.5);
  console.log(`  ${state.seeds.length} seeds`);
  saveState();
}

// ---------------------------------------------------------------- picking who to expand next
function neediestCells() {
  const cells = [];
  for (const tc of TIME_CLASSES) for (let b = 0; b < BANDS; b++) cells.push({ k: `${tc}:${b}`, n: fill[`${tc}:${b}`] || 0 });
  return cells.filter((c) => c.n < QUOTA).sort((a, b) => a.n - b.n);
}
function nextPlayer() {
  // Prefer an opponent we know sits in an under-filled cell.
  for (const { k } of neediestCells()) {
    const list = state.candidates[k];
    while (list && list.length) {
      const u = list.splice(Math.floor(Math.random() * list.length), 1)[0];
      if (!seen.has(u)) return u;
    }
  }
  while (state.seeds.length) {
    const u = state.seeds.pop();
    if (!seen.has(u)) return u;
  }
  return null;
}

// ---------------------------------------------------------------- game filtering
const plyCount = (pgn) => {
  const moves = pgn.split(/\n\n/).slice(1).join(" ").replace(/\{[^}]*\}/g, " ").replace(/\d+\.(\.\.)?/g, " ");
  return moves.split(/\s+/).filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).length;
};
function usable(g) {
  if (g.rules !== "chess" || !g.rated || !TIME_CLASSES.includes(g.time_class) || !g.pgn) return false;
  if (/\[SetUp "1"\]/.test(g.pgn) && !/\[FEN "rnbqkbnr\/pppppppp\/8\/8\/8\/8\/PPPPPPPP\/RNBQKBNR w KQkq - 0 1"\]/.test(g.pgn)) return false;
  if (!g.white?.rating || !g.black?.rating) return false;
  return plyCount(g.pgn) >= 20; // at least 10 moves each
}
function eloFromPgn(pgn, side) {
  const m = new RegExp(`\\[${side}Elo "(\\d+)"\\]`).exec(pgn);
  return m ? +m[1] : null;
}

async function expand(username) {
  seen.add(username);
  const arch = await get(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`);
  const months = (arch?.archives || []).slice(-2).reverse();
  let added = 0;
  for (const url of months) {
    if ((perPlayer[username] || 0) >= MAX_PER_PLAYER) break;
    const j = await get(url);
    const games = (j?.games || []).filter(usable).sort(() => Math.random() - 0.5);
    for (const g of games) {
      // Rating going into the game (PGN header); fall back to the archive's rating.
      const wr = eloFromPgn(g.pgn, "White") || g.white.rating;
      const br = eloFromPgn(g.pgn, "Black") || g.black.rating;
      const wu = g.white.username.toLowerCase();
      const bu = g.black.username.toLowerCase();
      // Remember opponents as future candidates, filed under their cell.
      for (const [u, r] of [[wu, wr], [bu, br]]) {
        if (seen.has(u)) continue;
        const k = `${g.time_class}:${band(r)}`;
        (state.candidates[k] ||= []);
        if (state.candidates[k].length < 3000) state.candidates[k].push(u);
      }
      const id = g.url.split("/").pop();
      const k = `${g.time_class}:${band((wr + br) / 2)}`;
      if (haveGames.has(id) || (fill[k] || 0) >= QUOTA) continue;
      if ((perPlayer[wu] || 0) >= MAX_PER_PLAYER || (perPlayer[bu] || 0) >= MAX_PER_PLAYER) continue;
      const rec = {
        id,
        url: g.url,
        timeClass: g.time_class,
        timeControl: g.time_control,
        white: { username: wu, rating: wr },
        black: { username: bu, rating: br },
        pgn: g.pgn,
      };
      fs.appendFileSync(GAMES, JSON.stringify(rec) + "\n");
      haveGames.add(id);
      fill[k] = (fill[k] || 0) + 1;
      perPlayer[wu] = (perPlayer[wu] || 0) + 1;
      perPlayer[bu] = (perPlayer[bu] || 0) + 1;
      added++;
      if ((perPlayer[username] || 0) >= MAX_PER_PLAYER) break;
    }
  }
  return added;
}

function printFill() {
  const rows = TIME_CLASSES.map(
    (tc) => tc.padEnd(7) + Array.from({ length: BANDS }, (_, b) => String(fill[`${tc}:${b}`] || 0).padStart(5)).join("")
  );
  console.log("        " + Array.from({ length: BANDS }, (_, b) => String(b === 0 ? "<600" : b === BANDS - 1 ? "2600+" : 400 + b * 200).padStart(5)).join(""));
  rows.forEach((r) => console.log(r));
}

// ---------------------------------------------------------------- main
await loadSeeds();
console.log(`Target ${TARGET} games (quota ${QUOTA} per time-class x rating-band cell). Have ${total()}.`);
let players = 0;
let lastPrint = Date.now();
let stale = 0;
while (total() < TARGET && neediestCells().length) {
  const u = nextPlayer();
  if (!u) {
    console.log("Ran out of players to expand.");
    break;
  }
  const added = await expand(u);
  players++;
  stale = added ? 0 : stale + 1;
  if (players % 25 === 0) saveState();
  if (Date.now() - lastPrint > 60000) {
    lastPrint = Date.now();
    console.log(`\n[${new Date().toLocaleTimeString()}] ${total()} games from ${players} players this run, ${state.requests} requests`);
    printFill();
  }
  // The rarest cells (e.g. 2600+ rapid) may never fill; stop once nothing new is turning up.
  if (stale > 4000) {
    console.log("No new games for 4000 players; stopping.");
    break;
  }
}
saveState();
console.log(`\nDone: ${total()} games.`);
printFill();
