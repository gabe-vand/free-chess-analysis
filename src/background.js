// Opens the review page. The payload (the chess.com game URL)
// is handed over through chrome.storage.session so nothing needs to be in the URL.

async function openReview(payload, tab) {
  const key = "review-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  await chrome.storage.session.set({ [key]: payload || {} });
  chrome.tabs.create({
    url: chrome.runtime.getURL("analysis/analysis.html#" + key),
    index: tab ? tab.index + 1 : undefined,
    openerTabId: tab ? tab.id : undefined,
  });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === "open-review") openReview(msg.payload, sender.tab);
});

// Toolbar button: review the game in the current chess.com tab, or open an empty board.
chrome.action.onClicked.addListener(async (tab) => {
  let payload = {};
  if (tab.url && /^https:\/\/www\.chess\.com\//.test(tab.url)) {
    try {
      payload = await chrome.tabs.sendMessage(tab.id, { type: "collect" });
    } catch {
      payload = { url: tab.url };
    }
  }
  openReview(payload, tab);
});
