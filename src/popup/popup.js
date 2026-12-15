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
bindSelect("themeMode", "fgr:themeMode", "site");
bindSelect("board", "fgr:board", "wood4");
bindSelect("pieces", "fgr:pieces", "merida");
bindSelect("openMode", "fgr:openMode", "overlay");
bindCheck("autoPopup", "fgr:autoPopup");
bindCheck("sounds", "fgr:sounds");
bindCheck("preAnalyse", "fgr:preAnalyse");

// Low-time warnings (content/clock.js): off by default; when on, pick when they start (3–15 s)
// and how they warn. At least one way stays ticked. Redrawn from storage on every change, so
// this and the review page's Settings menu always agree.
const LOW_KEYS = ["fgr:lowTime", "fgr:lowTimeAt", "fgr:lowTimeFlash", "fgr:lowTimeNumber", "fgr:lowTimeVoice"];
const WAYS = [["lowTimeFlash", true], ["lowTimeNumber", false], ["lowTimeVoice", false]];
const lowTime = $("#lowTime");
const at = $("#lowTimeAt");
function showLowTimeOn(on) {
  lowTime.setAttribute("aria-pressed", String(on));
  $("#lowTimeOptions").hidden = !on;
}
const showAt = () => ($("#lowTimeAtValue").textContent = at.value + "s");
async function showLowTime() {
  const v = await chrome.storage.local.get(LOW_KEYS);
  showLowTimeOn(v["fgr:lowTime"] === true);
  at.value = String(Math.min(15, Math.max(3, Number(v["fgr:lowTimeAt"]) || 10)));
  showAt();
  for (const [id, fallback] of WAYS) {
    const w = v["fgr:" + id];
    $("#" + id).checked = typeof w === "boolean" ? w : fallback;
  }
}
showLowTime();
lowTime.onclick = () => {
  const on = lowTime.getAttribute("aria-pressed") !== "true";
  showLowTimeOn(on);
  set("fgr:lowTime", on);
};
at.oninput = showAt;
at.onchange = () => set("fgr:lowTimeAt", Number(at.value));
for (const [id] of WAYS) {
  const el = $("#" + id);
  el.onchange = () => {
    if (!WAYS.some(([w]) => $("#" + w).checked)) el.checked = true;
    set("fgr:" + id, el.checked);
  };
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && LOW_KEYS.some((k) => k in changes)) showLowTime();
});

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
