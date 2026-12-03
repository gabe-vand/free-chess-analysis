import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const background = readFileSync(new URL("../src/background.js", import.meta.url), "utf8");
const origin = "chrome-extension://test/";

function extension(stored = {}) {
  let receive;
  runInNewContext(background, {
    chrome: {
      runtime: {
        getURL: (path) => origin + path,
        onMessage: { addListener: (listener) => { receive = listener; } },
        onInstalled: { addListener() {} },
      },
      contextMenus: { onClicked: { addListener() {} } },
      storage: {
        local: {
          get: async (keys) => structuredClone(Object.fromEntries(keys.map((key) => [key, stored[key]]))),
          set: async (changes) => Object.assign(stored, structuredClone(changes)),
        },
      },
    },
  });

  function review(id, canShowPrompt = true) {
    return new Promise((resolve) => {
      const msg = { type: "record-reviewed-game", id, canShowPrompt };
      const sender = { url: origin + "analysis/analysis.html" };
      assert.equal(receive(msg, sender, (result) => resolve(result.milestone)), true);
    });
  }
  return { review, stored };
}

test("a fresh install prompts once at 10, 65, and 250 distinct reviews", async () => {
  const { review, stored } = extension();
  const prompts = [];
  for (let n = 1; n <= 251; n++) {
    if (n === 250) {
      assert.equal(await review("game-1"), null);
      assert.equal(stored["fgr:reviewsDone"], 249);
    }
    const milestone = await review(`game-${n}`);
    if (milestone) prompts.push(milestone);
  }
  assert.deepEqual(prompts, [10, 65, 250]);
  assert.equal(stored["fgr:reviewsDone"], 251);
});

test("upgrades skip milestones met before the first review on the new schedule", async () => {
  const { review, stored } = extension({ "fgr:reviewsDone": 80 });
  assert.equal(await review("game-81"), null);
  assert.equal(stored["fgr:ratePromptThrough"], 80);
  stored["fgr:reviewsDone"] = 249;
  assert.equal(await review("game-250"), 250);

  const { review: firstNewReview } = extension({ "fgr:reviewsDone": 9 });
  assert.equal(await firstNewReview("game-10"), 10);
});

test("previous deferrals and permanent prompt choices carry over", async () => {
  const { review, stored } = extension({ "fgr:reviewsDone": 9, "fgr:ratePrompt": "snoozed" });
  assert.equal(await review("game-10"), null);
  stored["fgr:reviewsDone"] = 64;
  assert.equal(await review("game-65"), 65);

  for (const choice of ["rated", "never"]) {
    const { review } = extension({ "fgr:reviewsDone": 249, "fgr:ratePrompt": choice });
    assert.equal(await review("game-250"), null);
  }
});

test("a hidden review leaves the milestone available to only one visible review", async () => {
  const { review, stored } = extension({ "fgr:reviewsDone": 9 });
  assert.equal(await review("game-10", false), null);
  assert.equal(stored["fgr:reviewsDone"], 10);

  assert.deepEqual(await Promise.all([review("game-10"), review("game-11")]), [10, null]);
  assert.equal(stored["fgr:reviewsDone"], 11);
  assert.equal(await review("game-10"), null);
});
