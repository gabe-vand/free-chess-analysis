import assert from "node:assert/strict";
import { test } from "node:test";
import { gameRatings } from "../src/core/rating.js";

function game(accuracy, acpl, classes, loss, turns = 24) {
  const moves = [];
  const opponentClasses = ["best", "good", "best", "inaccuracy", "mistake"];
  for (let i = 0; i < turns; i++) {
    moves.push(["w", classes[i % classes.length], loss]);
    moves.push(["b", opponentClasses[i % opponentClasses.length], 0.045]);
  }
  return { accuracy: { w: accuracy, b: 77 }, acpl: { w: acpl, b: 65 }, moves };
}

const drawAt700 = (g, timeControl) => gameRatings(g, timeControl, { w: 700, b: 700 }, "1/2-1/2").w;

test("ordinary games stay near account Elo while clean games can reach 1500", () => {
  const ordinary = game(75, 77, ["best", "excellent", "good", "mistake", "blunder"], 0.05);
  const strong = game(98, 7, ["best", "best", "best", "excellent"], 0.003);
  assert.ok(Math.abs(drawAt700(ordinary, "180+2") - 700) <= 150);
  assert.ok(drawAt700(strong, "180+2") >= 1450);
});

test("perfect play can score well above account Elo across time controls", () => {
  const perfect = game(100, 0, ["best"], 0);
  for (const timeControl of ["60", "180+2", "600"]) {
    assert.ok(drawAt700(perfect, timeControl) >= 1500, timeControl);
  }
});

test("a perfect game still needs enough non-book moves for a rating", () => {
  assert.equal(drawAt700(game(100, 0, ["best"], 0, 7), "180+2"), null);
});
