import { buildGame, gameFromPgn, START_FEN } from "./game.js";
import { FairPlayError } from "./chesscom.js";

// Lichess games, from Lichess's public API (https://lichess.org/api). Lichess game ids are 8
// letters/digits; a player's own link to a game adds 4 more (/<id><playerId>), and game pages can
// end in /white or /black (the side shown at the bottom) and #<ply>.

const ORIGIN = "https://lichess.org";
// Top-level Lichess pages whose names happen to be 8 letters long, so they aren't games.
const NOT_GAMES = new Set(["analysis", "training", "practice", "streamer", "insights", "tutorial", "calendar", "external", "features", "download", "timeline", "accounts"]);
const GAME_PATH = /^\/(?:game\/export\/|game\/|embed\/game\/|embed\/)?([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/;
// Lichess statuses of a game that hasn't ended yet ("created": not started, "started": being played).
const ONGOING = new Set(["created", "started"]);
const STANDARD = new Set(["standard", "fromPosition"]);

/** { site: 'lichess', id, color: 'white'|'black'|null } from a Lichess game path, or null. */
export function parseLichessPath(path) {
  const m = GAME_PATH.exec(path || "");
  if (!m || NOT_GAMES.has(m[1].toLowerCase())) return null;
  const c = /\/(white|black)\/?$/.exec(path);
  return { site: "lichess", id: m[1], color: c ? c[1] : null };
}

/** The same from a full Lichess URL (lichess.org only), or null. */
export function parseLichessUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)lichess\.org$/.test(u.hostname)) return null;
  return parseLichessPath(u.pathname);
}

/**
 * Lichess's clock as a chess.com-style TimeControl header (what the rating model reads):
 * "300+3" / "180" for real-time games (seconds + increment), "1/<seconds per move>" for
 * correspondence, null when there's no clock.
 */
export function lichessTimeControl(json) {
  if (json.clock && Number.isFinite(json.clock.initial)) {
    const inc = json.clock.increment || 0;
    return inc ? `${json.clock.initial}+${inc}` : `${json.clock.initial}`;
  }
  if (Number.isFinite(json.daysPerTurn)) return `1/${json.daysPerTurn * 86400}`;
  return null;
}

const STATUS_TEXT = {
  mate: "checkmate",
  resign: "resignation",
  outoftime: "timeout",
  timeout: "abandonment",
  cheat: "fair-play violation",
  variantEnd: "variant end",
};
const playerName = (p, color) =>
  (p && p.user && p.user.name) || (p && p.aiLevel ? `Stockfish level ${p.aiLevel}` : color === "white" ? "White" : "Black");

/** A short result line like chess.com's ("thibault won by resignation", "Draw by stalemate"). */
export function lichessResultText(json) {
  const s = json.status;
  if (s === "aborted") return "Game aborted";
  if (json.winner) {
    const who = playerName(json.players && json.players[json.winner], json.winner);
    return STATUS_TEXT[s] ? `${who} won by ${STATUS_TEXT[s]}` : `${who} won`;
  }
  if (s === "stalemate") return "Draw by stalemate";
  return "Draw";
}

/** Fair play: true when Lichess says the game is over (anything but "created"/"started"). */
export const lichessFinished = (json) => !!json && typeof json.status === "string" && !ONGOING.has(json.status);

/**
 * Turns Lichess's game JSON (game export / user games API, with pgnInJson=true) into our game
 * model. Refuses games still being played and variants.
 */
export function gameFromLichessJson(json) {
  if (!json || !json.id) throw new Error("Lichess didn't return a game.");
  if (!lichessFinished(json)) {
    throw new FairPlayError("This game is still in progress. Come back for a review once it's over.");
  }
  if (json.variant && !STANDARD.has(json.variant)) {
    throw new Error(`Variant games (${json.variant}) aren't supported.`);
  }
  const extra = { key: `lichess-${json.id}`, source: `${ORIGIN}/${json.id}` };
  let game;
  if (json.pgn) {
    game = gameFromPgn(json.pgn, extra);
  } else {
    const moves = String(json.moves || "").split(/\s+/).filter(Boolean);
    game = buildGame({ startFen: json.initialFen || START_FEN, moves, headers: {}, ...extra });
  }
  const h = game.headers;
  const w = (json.players && json.players.white) || {};
  const b = (json.players && json.players.black) || {};
  // Fill what the review needs from the JSON (it's the same data as the PGN, but the PGN can
  // be missing or use placeholders, e.g. "-" for correspondence clocks).
  if (!h.White) h.White = playerName(w, "white");
  if (!h.Black) h.Black = playerName(b, "black");
  if (!h.WhiteElo && Number.isFinite(w.rating)) h.WhiteElo = String(w.rating);
  if (!h.BlackElo && Number.isFinite(b.rating)) h.BlackElo = String(b.rating);
  if (!h.Result || h.Result === "*") h.Result = json.winner === "white" ? "1-0" : json.winner === "black" ? "0-1" : "1/2-1/2";
  const tc = lichessTimeControl(json);
  if (tc) h.TimeControl = tc;
  else delete h.TimeControl;
  if (!h.Site) h.Site = extra.source;
  return game;
}

/**
 * Downloads a finished game from Lichess. Checks with Lichess that the game is over before
 * using any of it; games in progress are refused.
 */
export async function fetchLichessGame(ref, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${ORIGIN}/game/export/${encodeURIComponent(ref.id)}?pgnInJson=true&clocks=false&evals=false&literate=false`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 404) throw new Error("Lichess has no game with that link.");
  if (res.status === 429) throw new Error("Lichess is asking us to slow down. Try again in a minute.");
  if (!res.ok) throw new Error(`Lichess returned ${res.status}`);
  return gameFromLichessJson(await res.json());
}

/**
 * A player's latest finished standard games on Lichess, shaped like chess.com's recentGames()
 * entries (plus `site` and the raw `json` for gameFromLichessJson).
 */
export async function recentLichessGames(username, limit = 20, { fetchImpl = fetch } = {}) {
  const name = encodeURIComponent(username.trim());
  // Only finished games are listed (the API's default; ongoing=false is spelled out anyway).
  const url = `${ORIGIN}/api/games/user/${name}?max=${limit + 10}&pgnInJson=true&clocks=false&evals=false&ongoing=false&finished=true`;
  const res = await fetchImpl(url, { headers: { Accept: "application/x-ndjson" } });
  if (res.status === 404) throw new Error("No Lichess player with that username.");
  if (res.status === 429) throw new Error("Lichess is asking us to slow down. Try again in a minute.");
  if (!res.ok) throw new Error(`Lichess API error ${res.status}`);
  const text = await res.text();
  const games = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let g;
    try {
      g = JSON.parse(line);
    } catch {
      continue;
    }
    if (!lichessFinished(g) || (g.variant && !STANDARD.has(g.variant))) continue;
    const side = (color) => {
      const p = (g.players && g.players[color]) || {};
      return {
        username: playerName(p, color),
        rating: Number.isFinite(p.rating) ? p.rating : "?",
        result: g.winner === color ? "win" : g.winner ? "loss" : "draw",
      };
    };
    games.push({
      site: "lichess",
      url: `${ORIGIN}/${g.id}`,
      pgn: g.pgn,
      white: side("white"),
      black: side("black"),
      timeClass: g.speed || "",
      endTime: Math.round((g.lastMoveAt || g.createdAt || 0) / 1000),
      json: g,
    });
    if (games.length >= limit) break;
  }
  return games;
}
