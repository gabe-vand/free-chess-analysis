import assert from "node:assert/strict";
import { test } from "node:test";
import { FairPlayError, fetchGame, parseGameUrl } from "../src/core/chesscom.js";

const ref = { type: "live", id: "123456789012" };
const callback = `https://www.chess.com/callback/live/game/${ref.id}`;
const game = { id: ref.id, isFinished: true, moveList: "mC0K" }; // 1. e4 e5
const response = (data) => Response.json({ game: data });

test("a just-finished review retries until the moves are available", async (t) => {
  const responses = [{ ...game, moveList: "" }, game];
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, callback);
    assert.equal(options.cache, "no-store");
    return response(responses.shift());
  });

  const result = await fetchGame(ref, { confirmedFinished: true });
  assert.deepEqual(result.plies.map((ply) => ply.san), ["e4", "e5"]);
  assert.equal(fetch.mock.callCount(), 2);
});

test("a pasted link loads a finished game with one fresh request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => response(game));

  const result = await fetchGame(ref);
  assert.equal(result.key, `live-${ref.id}`);
  assert.equal(result.plies.length, 2);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a finished-page hint still requires the game data to confirm the result", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => response({ ...game, isFinished: false }));

  await assert.rejects(fetchGame(ref, { confirmedFinished: true, players: ["alice"] }), FairPlayError);
  assert.equal(fetch.mock.callCount(), 3);
  assert.ok(fetch.mock.calls.every(({ arguments: [url] }) => url === callback));
});

const botRef = { type: "computer", id: "3090853966" };
const botUrl = `https://www.chess.com/game/computer/${botRef.id}`;
const botCallback = `https://www.chess.com/computer/callback/game/${botRef.id}`;

test("bot game and review links resolve to the same game", () => {
  assert.deepEqual(parseGameUrl(botUrl), botRef);
  assert.deepEqual(parseGameUrl(`https://www.chess.com/analysis/game/computer/${botRef.id}/review?move=12`), botRef);
  assert.equal(parseGameUrl(`${botUrl}extra`), null);
});

test("imports the moves and headers from the bot match callback", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, botCallback);
    assert.equal(options.credentials, "include");
    return response({
      id: Number(botRef.id),
      isFinished: true,
      typeName: "Standard Chess",
      moveList: "mCYIlBIBks2UsBZJCJ!Tbs92gv8!fm5ZegZPcMPJsJ7JdrJrir6SmA97AS1Sfe!1vK18Kv81vK18Kv81",
      pgnHeaders: { Black: "Li-BOT", BlackElo: 2000, Result: "1/2-1/2", TimeControl: "180+2" },
    });
  });

  const result = await fetchGame(botRef);
  assert.equal(result.key, `computer-${botRef.id}`);
  assert.equal(result.source, botUrl);
  assert.equal(result.headers.Black, "Li-BOT");
  assert.equal(result.headers.Result, "1/2-1/2");
  assert.equal(result.warning, null);
  assert.equal(result.plies.length, 40);
  assert.equal(result.plies[0].san, "e4");
  assert.equal(result.plies.at(-1).san, "Kf7");
});

test("declines an unfinished bot match", async (t) => {
  t.mock.method(globalThis, "fetch", async () => response({ isFinished: false, moveList: "mC" }));

  await assert.rejects(fetchGame(botRef), FairPlayError);
});

test("an unavailable bot match cannot fall back to another game with the same id", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));

  await assert.rejects(fetchGame(botRef, { players: ["alice"] }), /chess.com returned 404/);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [botCallback]);
});
