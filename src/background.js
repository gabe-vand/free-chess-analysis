importScripts("support.js");

// Opens reviews. The payload (the chess.com game URL) is handed to the review page through
// chrome.storage.session so nothing needs to go in the URL.
//
// Where a review opens is the user's choice (setting "fgr:openMode"):
//   overlay - over the chess.com page, in the same tab (handled by the content script)
//   sametab - replaces the chess.com page; Back returns to the game
//   newtab  - a new tab next to the current one

async function storePayload(payload) {
  const key = "review-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  await chrome.storage.session.set({ [key]: payload || {} });
  return key;
}
const reviewUrl = (key) => chrome.runtime.getURL("analysis/analysis.html#" + key);

async function openReview(payload, tab, mode) {
  const url = reviewUrl(await storePayload(payload));
  if (mode === "sametab" && tab) return chrome.tabs.update(tab.id, { url });
  chrome.tabs.create({
    url,
    index: tab ? tab.index + 1 : undefined,
    openerTabId: tab ? tab.id : undefined,
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "open-review") openReview(msg.payload, sender.tab, msg.mode);
  if (msg.type === "prepare-review") {
    // For the overlay: store the payload and hand back the key for the embedded page.
    storePayload(msg.payload).then((key) => sendResponse({ key }));
    return true; // keep the channel open for the async reply
  }
});

// Toolbar button: on a chess.com game, review it the same way the page button does;
// anywhere else, open an empty review page (paste a PGN / search a username).
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url && /^https:\/\/www\.chess\.com\//.test(tab.url)) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: "review-now" });
      if (res && res.handled) return;
    } catch {
      /* content script not ready: fall through */
    }
  }
  openReview({}, tab, "newtab");
});

// Right-click on the toolbar icon: "Support this extension" (only when a link is configured).
// Left-click is unchanged, so this never gets in anyone's way.
chrome.runtime.onInstalled.addListener(() => {
  // Chrome doesn't put content scripts into tabs that were already open, so after an install,
  // update or reload, chess.com tabs would have no Free Review button until refreshed. Add it now.
  // (Any copy left over from the previous version notices it's disconnected and removes itself.)
  chrome.tabs.query({ url: "https://www.chess.com/*" }, (tabs) => {
    for (const tab of tabs) {
      const target = { tabId: tab.id };
      chrome.scripting.insertCSS({ target, files: ["content/content.css"] }).catch(() => {});
      chrome.scripting.executeScript({ target, files: ["content/content.js"] }).catch(() => {});
    }
  });
  chrome.contextMenus.removeAll(() => {
    if (!self.SUPPORT_URL) return;
    chrome.contextMenus.create({ id: "fgr-support", title: "♥ Support this extension", contexts: ["action"] });
  });
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "fgr-support" && self.SUPPORT_URL) chrome.tabs.create({ url: self.SUPPORT_URL });
});
