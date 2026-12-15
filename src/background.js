// Chrome runs this as a service worker and loads support.js here. The Firefox build lists
// support.js before this file in background.scripts (an event page, with no importScripts).
if (typeof importScripts === "function" && !self.SUPPORT_URL) importScripts("support.js");

// After an uninstall, Chrome opens a short optional feedback form (a GitHub issue template).
try {
  chrome.runtime.setUninstallURL(
    "https://github.com/gabe-vand/free-chess-analysis/issues/new?template=uninstall-feedback.md&title=Why%20did%20you%20uninstall%3F"
  );
} catch {
  /* not supported here */
}

// Opens reviews. The payload (the chess.com game URL) is handed to the review page through
// chrome.storage.session so nothing needs to go in the URL.
//
// Where a review opens is the user's choice (setting "fgr:openMode"):
//   overlay - over the chess.com or Lichess page, in the same tab (handled by the content script)
//   newtab  - a new tab next to the current one

async function storePayload(payload) {
  const key = "review-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  await chrome.storage.session.set({ [key]: payload || {} });
  return key;
}
const reviewUrl = (key) => chrome.runtime.getURL("analysis/analysis.html#" + key);

async function openReview(payload, tab, mode) {
  const url = reviewUrl(await storePayload(payload));
  chrome.tabs.create({
    url,
    index: tab ? tab.index + 1 : undefined,
    openerTabId: tab ? tab.id : undefined,
  });
}

const RATING_MILESTONES = [10, 65, 250];
const LAST_RATING_MILESTONE = RATING_MILESTONES.at(-1);

// Serialize writes from review tabs and overlays so only one can claim each milestone.
let reviewCountQueue = Promise.resolve();
async function recordReviewedGame(id, canShowPrompt) {
  const stored = await chrome.storage.local.get([
    "fgr:reviewedKeys", "fgr:reviewsDone", "fgr:ratePrompt", "fgr:ratePromptThrough",
  ]);
  const keys = stored["fgr:reviewedKeys"] || [];
  let count = Math.max(stored["fgr:reviewsDone"] || 0, keys.length);
  const choice = stored["fgr:ratePrompt"];
  // The count before this review is the upgrade baseline. Honor a deferral from the old schedule.
  let through = stored["fgr:ratePromptThrough"] ?? Math.max(count, choice === "snoozed" ? RATING_MILESTONES[0] : 0);
  const changes = {};
  if (!keys.includes(id)) {
    keys.push(id);
    changes["fgr:reviewedKeys"] = keys.slice(-LAST_RATING_MILESTONE);
    changes["fgr:reviewsDone"] = ++count;
  }
  let milestone = null;
  if (canShowPrompt && choice !== "rated" && choice !== "never") {
    milestone = RATING_MILESTONES.findLast((n) => n > through && n <= count) ?? null;
    if (milestone) through = milestone;
  }
  if (through !== stored["fgr:ratePromptThrough"]) changes["fgr:ratePromptThrough"] = through;
  if (Object.keys(changes).length) await chrome.storage.local.set(changes);
  return { milestone };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "open-review") openReview(msg.payload, sender.tab, msg.mode);
  if (msg.type === "open-support") openSupport();
  if (msg.type === "open-loader") openReview({}, null, "newtab"); // popup: paste a PGN / find games
  if (msg.type === "prepare-review") {
    // For the overlay: store the payload and hand back the key for the embedded page.
    storePayload(msg.payload).then((key) => sendResponse({ key }));
    return true; // keep the channel open for the async reply
  }
  if (msg.type === "record-reviewed-game" && typeof msg.id === "string"
      && sender.url?.startsWith(chrome.runtime.getURL("analysis/analysis.html"))) {
    const recording = reviewCountQueue.then(() => recordReviewedGame(msg.id, msg.canShowPrompt === true));
    reviewCountQueue = recording.catch(() => {});
    recording.then(sendResponse, () => sendResponse(null));
    return true;
  }
});

// The toolbar icon opens popup/popup.html (settings). Right-click on it adds
// "Support this extension" (only when a link is configured).
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  // First install: a short welcome page (how it works, plus a sample game to try).
  if (reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("welcome/welcome.html") });
  // "In the same tab" was removed in 1.1.0: anyone who had picked it gets the default (over the page).
  chrome.storage.local.get("fgr:openMode", (v) => {
    if (v && v["fgr:openMode"] === "sametab") chrome.storage.local.set({ "fgr:openMode": "overlay" });
  });
  // 1.4.0 no longer reads chess.com themes, and its Board and Pieces settings replace "Look".
  // Lichess users who kept the old default ("My Lichess theme") keep their Lichess look.
  chrome.storage.local.remove("fgr:theme");
  const before14 = reason === "update" && /^1\.[0-3]\./.test(previousVersion || "");
  chrome.storage.local.get(["fgr:themeMode", "fgr:themeLichess", "fgr:board", "fgr:pieces"], (v) => {
    if (!v) return;
    const keepLichess = before14 && v["fgr:themeMode"] !== "classic" && v["fgr:themeLichess"];
    const set = {};
    if (keepLichess && v["fgr:board"] == null) set["fgr:board"] = "lichess";
    if (keepLichess && v["fgr:pieces"] == null) set["fgr:pieces"] = "lichess";
    chrome.storage.local.set(set);
    chrome.storage.local.remove("fgr:themeMode");
  });
  // Chrome doesn't put content scripts into tabs that were already open, so after an install,
  // update or reload, chess.com tabs would have no Free Review button until refreshed. Add it now.
  // (Any copy left over from the previous version notices it's disconnected and removes itself.)
  chrome.tabs.query({ url: ["https://www.chess.com/*", "https://lichess.org/*"] }, (tabs) => {
    for (const tab of tabs) {
      const target = { tabId: tab.id };
      // On Lichess, content/lichess.js goes first (as in the manifest).
      const js = /^https:\/\/lichess\.org\//.test(tab.url || "") ? ["content/lichess.js", "content/content.js", "content/clock.js"] : ["content/content.js", "content/clock.js"];
      chrome.scripting.insertCSS({ target, files: ["content/content.css"] }).catch(() => {});
      chrome.scripting.executeScript({ target, files: js }).catch(() => {});
    }
  });
  chrome.contextMenus.removeAll(() => {
    if (!self.SUPPORT_URL) return;
    const title = chrome.i18n.getMessage("supportExtension") || "♥ Support this extension";
    chrome.contextMenus.create({ id: "fgr-support", title, contexts: ["action"] });
  });
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "fgr-support") openSupport();
});

/** Ko-fi's donation panel in a small pop-up window, centred over the window the user is in. */
async function openSupport() {
  if (!self.SUPPORT_PANEL_URL) return;
  const width = 440;
  const height = 720;
  let left, top;
  try {
    const w = await chrome.windows.getLastFocused();
    left = Math.round(w.left + (w.width - width) / 2);
    top = Math.round(w.top + Math.max(0, (w.height - height) / 2));
  } catch {
    /* no window to centre on */
  }
  chrome.windows.create({ url: self.SUPPORT_PANEL_URL, type: "popup", width, height, left, top, focused: true });
}
