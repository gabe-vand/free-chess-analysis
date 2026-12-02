// Are the API / PGN ratings post-game, and what K undoes the game's own rating change?
// Compares exact pre-game ratings (fetch-pre-ratings.mjs) with the reported rating and the result.
import fs from "fs";
import path from "path";
import { HERE } from "./lab.mjs";
const games = new Map(JSON.parse(fs.readFileSync(path.join(HERE, "data/cache.json"), "utf8")).map((g) => [g.id, g]));
const pre = new Map();
for (const l of fs.readFileSync(path.join(HERE, "data/pre-ratings.jsonl"), "utf8").split("\n")) if (l) { const x = JSON.parse(l); pre.set(x.id + x.c, x.pre); }
const rows = [];
for (const [key, p] of pre) {
  const id = key.slice(0, -1), c = key.slice(-1), g = games.get(id);
  if (!g) continue;
  const s = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 }[g.result]; if (s == null) continue;
  const S = c === "w" ? s : 1 - s;
  const post = g[c], oppPost = g[c === "w" ? "b" : "w"];
  const oppPre = pre.get(id + (c === "w" ? "b" : "w"));
  const E = 1 / (1 + 10 ** (((oppPre ?? oppPost) - p) / 400));
  rows.push({ d: post - p, x: S - E, tc: g.tc, S });
}
const fitK = (rs) => rs.reduce((a, r) => a + r.d * r.x, 0) / rs.reduce((a, r) => a + r.x * r.x, 0);
console.log(`${rows.length} players with exact pre-game rating`);
console.log(`post - pre: mean |change| ${(rows.reduce((a, r) => a + Math.abs(r.d), 0) / rows.length).toFixed(1)}; unchanged ${(100 * rows.filter((r) => r.d === 0).length / rows.length).toFixed(1)}%`);
console.log(`least-squares K (change = K (score - expected)): all ${fitK(rows).toFixed(1)}  ${["bullet", "blitz", "rapid"].map((t) => `${t} ${fitK(rows.filter((r) => r.tc === t)).toFixed(1)}`).join("  ")}`);
const res = rows.map((r) => r.d - fitK(rows) * r.x);
console.log(`residual SD after K: ${Math.sqrt(res.reduce((a, v) => a + v * v, 0) / res.length).toFixed(1)}  (|change| > 30: ${(100 * rows.filter((r) => Math.abs(r.d) > 30).length / rows.length).toFixed(1)}%)`);
const wins = rows.filter((r) => r.S === 1).map((r) => r.d).sort((a, b) => a - b), losses = rows.filter((r) => r.S === 0).map((r) => r.d).sort((a, b) => a - b);
console.log(`wins: median change ${wins[wins.length >> 1]}, 10-90% ${wins[Math.floor(wins.length * 0.1)]}..${wins[Math.floor(wins.length * 0.9)]};  losses: median ${losses[losses.length >> 1]}, 10-90% ${losses[Math.floor(losses.length * 0.1)]}..${losses[Math.floor(losses.length * 0.9)]}`);
