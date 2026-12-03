import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGame, materialBalance } from "../src/core/game.js";

const balanceAt = (game, ply) => materialBalance(game.positions[ply].split(" ", 1)[0]);

test("equal captures cancel as the review advances", () => {
  const game = buildGame({ moves: ["e4", "d5", "exd5", "Qxd5"] });
  const even = { lead: 0, pieces: { w: [], b: [] } };
  assert.deepEqual(balanceAt(game, 0), even);
  assert.deepEqual(balanceAt(game, 3), { lead: 1, pieces: { w: [{ type: "p", count: 1 }], b: [] } });
  assert.deepEqual(balanceAt(game, 4), even);
});

test("different unmatched pieces appear on both sides", () => {
  assert.deepEqual(materialBalance("4k3/8/8/8/8/8/8/1bR1K3"), {
    lead: 2,
    pieces: { w: [{ type: "r", count: 1 }], b: [{ type: "b", count: 1 }] },
  });
});

test("promotions and en passant use the pieces on the board", () => {
  const promotion = buildGame({ startFen: "7k/P7/8/8/8/8/8/7K w - - 0 1", moves: ["a8=Q+"] });
  assert.equal(balanceAt(promotion, 0).lead, 1);
  assert.deepEqual(balanceAt(promotion, 1), { lead: 9, pieces: { w: [{ type: "q", count: 1 }], b: [] } });
  const enPassant = buildGame({ moves: ["e4", "a6", "e5", "d5", "exd6"] });
  assert.equal(balanceAt(enPassant, 5).lead, 1);
});
