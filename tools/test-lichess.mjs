// Tests the Lichess loader (src/core/lichess.js): URL parsing, TimeControl conversion, the
// fair-play refusal of games in progress, and real downloads from Lichess's public API.
//   node tools/test-lichess.mjs [lichess username]
// The network part needs internet access; it's skipped with --offline.
import assert from "assert/strict";
import {
  parseLichessUrl,
  lichessTimeControl,
  lichessResultText,
  gameFromLichessJson,
  fetchLichessGame,
  recentLichessGames,
} from "../src/core/lichess.js";
import { FairPlayError } from "../src/core/chesscom.js";
import { timeClassOf } from "../src/core/rating.js";

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    console.error("FAIL " + name + "\n     " + (e.stack || e));
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------ URL parsing
await test("parses game URLs", () => {
  const id = (u) => (parseLichessUrl(u) || {}).id || null;
  assert.equal(id("https://lichess.org/DEOIN4qT"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qT/"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qT/white"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qT/black#42"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qT#12"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qTab12"), "DEOIN4qT"); // player's own link: first 8
  assert.equal(id("https://lichess.org/game/export/DEOIN4qT"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/game/DEOIN4qT"), "DEOIN4qT"); // where Lichess redirects spectators
  assert.equal(id("https://lichess.org/embed/game/DEOIN4qT"), "DEOIN4qT");
  assert.equal(id("https://lichess.org/DEOIN4qT?foo=1"), "DEOIN4qT");
  assert.equal(parseLichessUrl("https://lichess.org/DEOIN4qT/black").color, "black");
});
await test("rejects non-game URLs", () => {
  for (const u of [
    "https://lichess.org/",
    "https://lichess.org/training",
    "https://lichess.org/practice",
    "https://lichess.org/streamer",
    "https://lichess.org/@/thibault",
    "https://lichess.org/study/abcdefgh",
    "https://lichess.org/analysis",
    "https://lichess.org/DEOIN4q", // 7 chars
    "https://lichess.org/DEOIN4qTa", // 9 chars
    "https://www.chess.com/game/live/123456789",
    "https://evil.example/DEOIN4qT",
    "not a url",
  ]) {
    assert.equal(parseLichessUrl(u), null, u);
  }
});

// ------------------------------------------------------------ JSON -> game
await test("converts clocks to chess.com-style TimeControl", () => {
  assert.equal(lichessTimeControl({ clock: { initial: 300, increment: 3 } }), "300+3");
  assert.equal(lichessTimeControl({ clock: { initial: 180, increment: 0 } }), "180");
  assert.equal(lichessTimeControl({ clock: { initial: 15, increment: 0 } }), "15");
  assert.equal(lichessTimeControl({ daysPerTurn: 3 }), "1/259200");
  assert.equal(lichessTimeControl({}), null);
  assert.equal(timeClassOf(lichessTimeControl({ clock: { initial: 60, increment: 0 } })), "bullet");
  assert.equal(timeClassOf(lichessTimeControl({ clock: { initial: 300, increment: 3 } })), "blitz");
  assert.equal(timeClassOf(lichessTimeControl({ clock: { initial: 900, increment: 10 } })), "rapid");
  assert.equal(timeClassOf(lichessTimeControl({ daysPerTurn: 1 })), "daily");
});

const FINISHED = {
  id: "TESTgame",
  variant: "standard",
  speed: "blitz",
  status: "resign",
  winner: "black",
  players: { white: { user: { name: "alice" }, rating: 1500 }, black: { user: { name: "bob" }, rating: 1550 } },
  moves: "e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#",
  clock: { initial: 300, increment: 0 },
};
await test("builds a game from JSON without a PGN", () => {
  const g = gameFromLichessJson({ ...FINISHED, status: "mate", winner: "white" });
  assert.equal(g.plies.length, 7);
  assert.equal(g.headers.White, "alice");
  assert.equal(g.headers.BlackElo, "1550");
  assert.equal(g.headers.Result, "1-0");
  assert.equal(g.headers.TimeControl, "300");
  assert.equal(g.key, "lichess-TESTgame");
  assert.equal(g.source, "https://lichess.org/TESTgame");
  assert.equal(lichessResultText({ ...FINISHED, status: "mate", winner: "white" }), "alice won by checkmate");
});
await test("PGN headers win, '-' TimeControl replaced from JSON", () => {
  const pgn = `[Event "x"]\n[White "Al"]\n[Black "Bo"]\n[Result "0-1"]\n[WhiteElo "1500"]\n[BlackElo "1550"]\n[TimeControl "-"]\n\n1. e4 e5 0-1\n`;
  const g = gameFromLichessJson({ ...FINISHED, pgn, clock: undefined, daysPerTurn: 2 });
  assert.equal(g.headers.White, "Al");
  assert.equal(g.headers.TimeControl, "1/172800");
  assert.equal(g.plies.length, 2);
});
await test("refuses games in progress (fair play)", () => {
  for (const status of ["started", "created"]) {
    assert.throws(() => gameFromLichessJson({ ...FINISHED, status, winner: undefined }), FairPlayError);
  }
  assert.throws(() => gameFromLichessJson({ ...FINISHED, status: undefined }), FairPlayError);
});
await test("refuses variants", () => {
  assert.throws(() => gameFromLichessJson({ ...FINISHED, variant: "chess960" }), /Variant/);
  assert.doesNotThrow(() => gameFromLichessJson({ ...FINISHED, variant: "fromPosition", initialFen: undefined }));
});

// ------------------------------------------------------------ live API
if (!process.argv.includes("--offline")) {
  const user = process.argv.slice(2).find((a) => !a.startsWith("--")) || "thibault";
  let list = [];
  await test(`recent games of ${user} (user games API)`, async () => {
    list = await recentLichessGames(user, 5);
    assert.ok(list.length > 0, "no games");
    for (const g of list) {
      assert.equal(g.site, "lichess");
      assert.match(g.url, /^https:\/\/lichess\.org\/[a-zA-Z0-9]{8}$/);
      assert.ok(g.white.username && g.black.username);
      const game = gameFromLichessJson(g.json);
      assert.ok(game.plies.length > 0 || g.json.status === "aborted", "no moves");
      assert.ok(game.headers.Result && game.headers.Result !== "*");
    }
    console.log(`     ${list.length} games, e.g. ${list[0].url} ${list[0].white.username} vs ${list[0].black.username}`);
  });
  await test("downloads one finished game (game export API) end to end", async () => {
    const url = (list[0] && list[0].url) || "https://lichess.org/DEOIN4qT";
    const ref = parseLichessUrl(url + "/black#10");
    const game = await fetchLichessGame(ref);
    const h = game.headers;
    console.log(`     ${url}: ${h.White} (${h.WhiteElo}) vs ${h.Black} (${h.BlackElo}) ${h.Result} TC=${h.TimeControl} plies=${game.plies.length}`);
    assert.ok(game.plies.length > 0);
    assert.match(h.TimeControl || "", /^\d+(\+\d+)?$|^1\/\d+$/);
    assert.ok(timeClassOf(h.TimeControl));
    assert.ok(h.WhiteElo && h.BlackElo);
    assert.equal(game.key, `lichess-${ref.id}`);
    assert.ok(game.positions.length === game.plies.length + 1);
  });
  await test("unknown game id gives a clear error", async () => {
    await assert.rejects(fetchLichessGame({ id: "zzzzzzzz" }), /no game|404|Lichess/);
  });
  await test("unknown user gives a clear error", async () => {
    await assert.rejects(recentLichessGames("this_user_does_not_exist_x9q"), /No Lichess player|error/);
  });
  // A game in progress, if the user is playing one right now (best effort: there may be none).
  await test("refuses a live game from the API (if one is being played)", async () => {
    const res = await fetch(`https://lichess.org/api/user/${encodeURIComponent(user)}`);
    const playing = res.ok && (await res.json()).playing;
    const ref = playing && parseLichessUrl(playing);
    if (!ref) return console.log("     (no game in progress right now; skipped)");
    try {
      await fetchLichessGame(ref);
      console.log("     (that game has ended meanwhile)");
    } catch (e) {
      assert.ok(e instanceof FairPlayError, e.message);
      console.log(`     ${playing}: refused (${e.message})`);
    }
  });
}

console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
