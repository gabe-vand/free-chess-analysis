import assert from "node:assert/strict";
import { test } from "node:test";
import { FairPlayError, fetchGame } from "../src/core/chesscom.js";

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
