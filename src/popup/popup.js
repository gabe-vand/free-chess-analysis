// Toolbar popup: the extension's settings, plus a pointer to the "Free Review" button.
// Reviews are opened from chess.com, not from here. Same storage keys and defaults as the
// review page's Settings menu, so both stay in sync.

const $ = (s) => document.querySelector(s);
const get = async (k) => (await chrome.storage.local.get(k))[k];
const set = (k, v) => chrome.storage.local.set({ [k]: v });

function bindSelect(id, key, fallback, parse = (v) => v) {
  const el = $("#" + id);
  get(key).then((v) => (el.value = String(v ?? fallback)));
  el.onchange = () => set(key, parse(el.value));
}
function bindCheck(id, key) {
  const el = $("#" + id);
  get(key).then((v) => (el.checked = v !== false)); // all default to on
  el.onchange = () => set(key, el.checked);
}

bindSelect("depth", "fgr:depth", 16, Number);
bindSelect("themeMode", "fgr:themeMode", "chesscom");
bindSelect("openMode", "fgr:openMode", "overlay");
bindCheck("autoPopup", "fgr:autoPopup");
bindCheck("sounds", "fgr:sounds");
bindCheck("preAnalyse", "fgr:preAnalyse");

// On a finished chess.com or Lichess game: offer the review in a new tab (in-progress games never get one).
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/(www\.chess\.com|lichess\.org)\//.test(tab.url || "")) return;
  let status;
  try {
    status = await chrome.tabs.sendMessage(tab.id, { type: "game-status" });
  } catch {
    return; // content script not there (yet)
  }
  if (!status || !status.game) return;
  if (!status.finished) {
    $("#hint").removeAttribute("data-i18n-html"); // so ../i18n.js doesn't put the default hint back
    $("#hint").textContent = chrome.i18n.getMessage("popupGameNotOver") || "Reviews open once the game is over.";
    return;
  }
  const btn = $("#openTab");
  btn.hidden = false;
  $("#hint").hidden = true;
  btn.onclick = async () => {
    await chrome.tabs.sendMessage(tab.id, { type: "review-in-tab" }).catch(() => {});
    window.close();
  };
})();

$("#loadOther").onclick = (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage({ type: "open-loader" });
  window.close();
};

if (self.SUPPORT_URL) {
  const a = $("#support");
  a.hidden = false;
  a.onclick = (e) => {
    e.preventDefault();
    chrome.runtime.sendMessage({ type: "open-support" });
    window.close();
  };
}
