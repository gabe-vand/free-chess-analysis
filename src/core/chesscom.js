import { decodeTCN } from "./tcn.js";
import { buildGame, gameFromPgn, START_FEN } from "./game.js";

/** Extracts { type: 'live'|'daily'|null, id } from a chess.com game URL. */
export function parseGameUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)chess\.com$/.test(u.hostname)) return null;
  const p = u.pathname;
  let m = p.match(/\/game\/(live|daily)\/(\d+)/) || p.match(/\/(live|daily)\/game\/(\d+)/);
  if (m) return { type: m[1], id: m[2] };
  m = p.match(/\/game\/(\d+)/) || p.match(/\/(?:live|daily)#?g=(\d+)/);
  if (m) return { type: null, id: m[1] };
  return null;
}

export class FairPlayError extends Error {}

/**
 * Downloads a finished game from chess.com and turns it into our game model.
 * First the game data chess.com's own game page uses; if that fails (changed, blocked, down),
 * the game is looked up in the players' monthly archives on chess.com's public API instead.
 * `players`: usernames to try for that (the logged-in user and the two players on the page).
 */
export async function fetchGame(ref, { players = [] } = {}) {
  try {
    return await fetchGameFromCallback(ref);
  } catch (e) {
    if (e instanceof FairPlayError || /Variant/.test(e.message)) throw e;
    const fromApi = await fetchGameFromArchives(ref, players).catch(() => null);
    if (fromApi) return fromApi;
    throw e;
  }
}

/**
 * The game from a player's monthly archive (public API). Archives only ever contain finished
 * games. Tries this month and last month, for each username given.
 */
export async function fetchGameFromArchives(ref, players) {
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
      const entry = ((await res.json()).games || []).find((g) => g.url && g.url.endsWith(`/${ref.id}`));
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
      const res = await fetch(`https://www.chess.com/callback/${t}/game/${ref.id}`, { credentials: "include" });
      if (!res.ok) {
        lastErr = `chess.com returned ${res.status}`;
        continue;
      }
      const json = await res.json();
      const g = json.game;
      if (!g || g.moveList == null) continue;
      const headers = { ...(g.pgnHeaders || {}) };
      const variant = (g.typeName || "").toLowerCase();
      if (variant && !/standard|chess$/.test(variant) && variant !== "chess") {
        throw new Error(`Variant games (${g.typeName}) aren't supported.`);
      }
      // Fair play: never analyse a game that is still being played.
      if (g.isFinished !== true) {
        throw new FairPlayError("This game is still in progress. Come back for a review once it's over.");
      }
      const moves = decodeTCN(g.moveList);
      return buildGame({
        startFen: headers.FEN || START_FEN,
        moves,
        headers,
        key: `${t}-${ref.id}`,
        source: `https://www.chess.com/game/${t}/${ref.id}`,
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
