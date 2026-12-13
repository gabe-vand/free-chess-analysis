import { decodeTCN } from "./tcn.js";
import { buildGame, gameFromPgn, START_FEN } from "./game.js";

// A game is identified by its number (/game/live/123456789012) or, on some pages such as
// /analysis/game/live/<uuid>, by its UUID. Always the whole path segment: matching just the
// digits at the start of a UUID once loaded an unrelated game.
const GAME_ID = "(\\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=/|$)";
const GAME_PATHS = [
  [new RegExp(`/game/(live|daily|computer)/${GAME_ID}`, "i"), 1, 2],
  [new RegExp(`/(live|daily)/game/${GAME_ID}`, "i"), 1, 2],
  [new RegExp(`/game/${GAME_ID}`, "i"), 0, 1],
];

/** Extracts { type: 'live'|'daily'|'computer'|null, id } from a chess.com game path, or null. */
export function parseGamePath(path) {
  for (const [re, t, i] of GAME_PATHS) {
    const m = re.exec(path);
    if (m) return { type: t ? m[t].toLowerCase() : null, id: m[i].toLowerCase() };
  }
  return null;
}

/** Extracts { type: 'live'|'daily'|'computer'|null, id } from a chess.com game URL. */
export function parseGameUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)chess\.com$/.test(u.hostname)) return null;
  const ref = parseGamePath(u.pathname);
  if (ref) return ref;
  const m = /\/(?:live|daily)#?g=(\d+)/.exec(u.pathname + u.hash);
  return m ? { type: null, id: m[1] } : null;
}

export class FairPlayError extends Error {}

/**
 * Downloads a finished game from chess.com and turns it into our game model.
 * First the game data chess.com's own game page uses; if that fails (changed, blocked, down),
 * live and daily games are looked up in the players' monthly archives on chess.com's public API.
 * `players`: usernames to try for that (the logged-in user and the two players on the page).
 * `confirmedFinished`: retry briefly when review was opened from a page with a verified result.
 */
export async function fetchGame(ref, { players = [], confirmedFinished = false } = {}) {
  let emptyGame;
  let lastError;
  // Right after a result appears, the callback can briefly have no moves yet.
  for (const delay of confirmedFinished ? [0, 300, 1000] : [0]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const game = await fetchGameFromCallback(ref);
      if (game.plies.length || !confirmedFinished) return game;
      emptyGame = game;
      lastError = null;
    } catch (e) {
      if (/Variant/.test(e.message)) throw e;
      lastError = e;
    }
  }
  if (lastError instanceof FairPlayError) throw lastError;
  const fromApi = await fetchGameFromArchives(ref, players).catch(() => null);
  if (fromApi || emptyGame) return fromApi || emptyGame;
  throw lastError;
}

/**
 * The game from a player's monthly archive (public API). Archives only ever contain finished
 * games. Tries this month and last month, for each username given.
 */
export async function fetchGameFromArchives(ref, players) {
  // Bot games aren't in the public archives, and their ids can overlap other game types.
  if (ref.type === "computer") return null;
  const names = [...new Set(players.filter(Boolean).map((p) => String(p).trim().toLowerCase()))];
  const now = new Date();
  const months = [0, 1].map((back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  for (const name of names) {
    for (const month of months) {
      const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(name)}/games/${month}`);
      if (!res.ok) continue;
      const entry = ((await res.json()).games || []).find((g) => g.uuid === ref.id || (g.url && g.url.endsWith(`/${ref.id}`)));
      if (!entry) continue;
      if (entry.rules !== "chess") throw new Error(`Variant games (${entry.rules}) aren't supported.`);
      return gameFromArchive(entry);
    }
  }
  return null;
}

async function fetchGameFromCallback(ref) {
  const types = ref.type ? [ref.type] : ["live", "daily"];
  let lastErr = "Game not found";
  for (const t of types) {
    try {
      const path = t === "computer" ? "/computer/callback" : `/callback/${t}`;
      const res = await fetch(`https://www.chess.com${path}/game/${ref.id}`, { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        lastErr = `chess.com returned ${res.status}`;
        continue;
      }
      const json = await res.json();
      const g = json.game;
      if (!g) continue;
      // Fair play: never analyse a game that is still being played.
      if (g.isFinished !== true) {
        throw new FairPlayError("This game is still in progress. Come back for a review once it's over.");
      }
      if (typeof g.moveList !== "string") continue;
      const headers = { ...(g.pgnHeaders || {}) };
      const variant = (g.typeName || "").toLowerCase();
      if (variant && !/standard|chess$/.test(variant) && variant !== "chess") {
        throw new Error(`Variant games (${g.typeName}) aren't supported.`);
      }
      const moves = decodeTCN(g.moveList);
      // Key and link by the game's number even when it was opened by UUID, so both share a cache.
      const id = g.id != null ? String(g.id) : ref.id;
      return buildGame({
        startFen: headers.FEN || START_FEN,
        moves,
        headers,
        key: `${t}-${id}`,
        source: `https://www.chess.com/game/${t}/${id}`,
      });
    } catch (e) {
      if (e instanceof FairPlayError || /Variant/.test(e.message)) throw e;
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

/** Latest finished standard games for a username, via chess.com's public API. */
export async function recentGames(username, limit = 25) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`;
  const res = await fetch(base);
  if (!res.ok) throw new Error(res.status === 404 ? "No chess.com player with that username." : `chess.com API error ${res.status}`);
  const archives = (await res.json()).archives || [];
  const games = [];
  for (let i = archives.length - 1; i >= 0 && games.length < limit; i--) {
    const r = await fetch(archives[i]);
    if (!r.ok) break;
    const list = ((await r.json()).games || []).filter((g) => g.rules === "chess" && g.pgn);
    games.push(...list.reverse());
  }
  return games.slice(0, limit).map((g) => ({
    url: g.url,
    pgn: g.pgn,
    white: g.white,
    black: g.black,
    timeClass: g.time_class,
    endTime: g.end_time,
  }));
}

export function gameFromArchive(entry) {
  const ref = parseGameUrl(entry.url);
  return gameFromPgn(entry.pgn, {
    key: ref ? `${ref.type || "live"}-${ref.id}` : null,
    source: entry.url,
  });
}
