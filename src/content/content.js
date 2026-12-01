// Adds a "Free Review" button to finished chess.com games, pops up a review prompt when a
// game you're watching or playing ends, and remembers the user's board/piece theme so the
// review board can match it.
//
// Fair play: nothing appears until chess.com's own game data says the game is over.
// Games in progress are never read or analysed.
(() => {
  const BTN_ID = "fgr-review-btn";
  const POP_ID = "fgr-review-pop";
  const OVERLAY_ID = "fgr-review-overlay";
  const EXT_ORIGIN = new URL(chrome.runtime.getURL("")).origin;
  const POLL_MS = 5000; // how often to re-check a game that's still in progress
  const JUST_ENDED_MS = 3 * 60 * 1000; // a game that ended this recently counts as "just finished"

  /** { type: 'live'|'daily'|null, id } for game URLs, else null. */
  function gameRef() {
    const p = location.pathname;
    let m = p.match(/\/game\/(live|daily)\/(\d+)/) || p.match(/\/(live|daily)\/game\/(\d+)/);
    if (m) return { type: m[1], id: m[2] };
    m = p.match(/\/game\/(\d+)/);
    return m ? { type: null, id: m[1] } : null;
  }

  const finished = new Map(); // id -> { endTime, result } (finished games never change back)
  const seenInProgress = new Set(); // ids we saw unfinished during this page visit

  /** Returns { finished, endTime, result } or null if the game data couldn't be loaded. */
  async function gameStatus(ref) {
    if (finished.has(ref.id)) return { finished: true, ...finished.get(ref.id) };
    for (const t of ref.type ? [ref.type] : ["live", "daily"]) {
      try {
        const res = await fetch(`/callback/${t}/game/${ref.id}`, { credentials: "include" });
        if (!res.ok) continue;
        const json = await res.json();
        if (!json || !json.game) continue;
        const g = json.game;
        if (g.isFinished !== true) return { finished: false };
        const info = { endTime: typeof g.endTime === "number" ? g.endTime * 1000 : null, result: g.resultMessage || "" };
        finished.set(ref.id, info);
        return { finished: true, ...info };
      } catch {
        /* network error: treat as unknown */
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- UI
  async function openReview() {
    removePopup();
    const payload = { url: location.href };
    const mode = (await chrome.storage.local.get("fgr:openMode"))["fgr:openMode"] || "overlay";
    if (mode === "overlay") return showOverlay(payload);
    chrome.runtime.sendMessage({ type: "open-review", payload, mode });
  }

  // ---- review overlay: the extension's review page in a frame over chess.com
  let savedOverflow = null;
  async function showOverlay(payload) {
    if (document.getElementById(OVERLAY_ID)) return;
    const { key } = await chrome.runtime.sendMessage({ type: "prepare-review", payload });
    const wrap = document.createElement("div");
    wrap.id = OVERLAY_ID;
    wrap.innerHTML = `<div class="fgr-ov-frame">
        <iframe title="Free Game Review" allow="clipboard-write"></iframe>
        <button type="button" class="fgr-ov-close" title="Close review (Esc)" aria-label="Close review">&times;</button>
      </div>`;
    const iframe = wrap.querySelector("iframe");
    iframe.src = chrome.runtime.getURL("analysis/analysis.html") + "#" + key;
    iframe.addEventListener("load", () => iframe.focus());
    wrap.querySelector(".fgr-ov-close").addEventListener("click", closeOverlay);
    wrap.addEventListener("mousedown", (e) => { if (e.target === wrap) closeOverlay(); }); // click the backdrop
    savedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.appendChild(wrap);
  }
  function closeOverlay() {
    const el = document.getElementById(OVERLAY_ID);
    if (!el) return;
    el.remove();
    document.documentElement.style.overflow = savedOverflow || "";
  }
  // The review page asks to close itself (its Esc key / close button).
  window.addEventListener("message", (e) => {
    if (e.origin === EXT_ORIGIN && e.data && e.data.type === "fgr-close") closeOverlay();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && document.getElementById(OVERLAY_ID)) {
        e.stopPropagation();
        closeOverlay();
      }
    },
    true
  );

  function removeEl(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }
  const removePopup = () => removeEl(POP_ID);

  function showButton() {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = "Analyse this finished game with Stockfish (free, runs locally)";
    btn.innerHTML = '<span class="fgr-dot"></span>Free Review';
    btn.addEventListener("click", openReview);
    document.body.appendChild(btn);
  }

  function showPopup(result) {
    if (document.getElementById(POP_ID)) return;
    const pop = document.createElement("div");
    pop.id = POP_ID;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Review this game");
    pop.innerHTML = `
      <button type="button" class="fgr-x" aria-label="Close">&times;</button>
      <div class="fgr-title">Game over</div>
      <div class="fgr-result"></div>
      <button type="button" class="fgr-go"><span class="fgr-dot"></span>Review this game free</button>
      <div class="fgr-links">
        <button type="button" class="fgr-later">Not now</button>
        <button type="button" class="fgr-off">Don't show after games</button>
      </div>`;
    pop.querySelector(".fgr-result").textContent = result || "See your accuracy, best moves and mistakes.";
    pop.querySelector(".fgr-go").addEventListener("click", openReview);
    pop.querySelector(".fgr-x").addEventListener("click", removePopup);
    pop.querySelector(".fgr-later").addEventListener("click", removePopup);
    pop.querySelector(".fgr-off").addEventListener("click", () => {
      chrome.storage.local.set({ "fgr:autoPopup": false });
      removePopup();
    });
    document.body.appendChild(pop);
  }

  // Remember which games already got a prompt, so it shows once per game.
  function alreadyPrompted(id) {
    try {
      return JSON.parse(sessionStorage.getItem("fgr-prompted") || "[]").includes(id);
    } catch {
      return false;
    }
  }
  function markPrompted(id) {
    try {
      const ids = JSON.parse(sessionStorage.getItem("fgr-prompted") || "[]");
      ids.push(id);
      sessionStorage.setItem("fgr-prompted", JSON.stringify(ids.slice(-50)));
    } catch {
      /* storage unavailable */
    }
  }

  async function maybePrompt(ref, status) {
    if (alreadyPrompted(ref.id)) return;
    const justEnded =
      seenInProgress.has(ref.id) || (status.endTime && Date.now() - status.endTime < JUST_ENDED_MS);
    if (!justEnded) return;
    const pref = (await chrome.storage.local.get("fgr:autoPopup"))["fgr:autoPopup"];
    if (pref === false) return;
    markPrompted(ref.id);
    showPopup(status.result);
  }

  // ---------------------------------------------------------------- main loop
  let lastUrl = null;
  let lastCheck = 0;
  let checking = false;
  async function update() {
    const ref = gameRef();
    if (!ref) {
      lastUrl = location.href;
      removeEl(BTN_ID);
      removePopup();
      closeOverlay();
      return;
    }
    const urlChanged = location.href !== lastUrl;
    if (urlChanged) {
      removeEl(BTN_ID);
      removePopup();
      closeOverlay();
    }
    const known = finished.has(ref.id) && document.getElementById(BTN_ID);
    const due = urlChanged || (!known && Date.now() - lastCheck > POLL_MS);
    if (!due || checking) return;
    lastUrl = location.href;
    lastCheck = Date.now();
    checking = true;
    try {
      const status = await gameStatus(ref);
      const cur = gameRef();
      if (!status || !cur || cur.id !== ref.id) return; // navigated away meanwhile
      if (!status.finished) {
        seenInProgress.add(ref.id);
        return;
      }
      showButton();
      await maybePrompt(ref, status);
    } finally {
      checking = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "review-now") {
      // Toolbar icon. The review page itself refuses unfinished games.
      if (!gameRef()) return sendResponse({ handled: false });
      openReview();
      sendResponse({ handled: true });
    }
  });

  // ---------------------------------------------------------------- theme detection
  // chess.com draws the board with WebGL, so instead of reading CSS we watch which theme
  // images the page downloads.
  const THEME_RE = /^https:\/\/images\.chesscomfiles\.com\/chess-themes\/(boards|pieces)\/([\w-]+)\//;
  const found = {};
  let saveTimer = null;
  function noteResource(url) {
    url = url.split("?")[0];
    const m = THEME_RE.exec(url);
    if (!m) return;
    if (m[1] === "boards") {
      found.board = m[2];
      found.boardUrl = url;
    } else {
      const t = url.replace(/\/[wb][prnbqk]\.(png|webp|svg)$/, "/{p}.$1");
      if (t === url) return;
      found.pieces = m[2];
      found.pieceTemplate = t;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveTheme, 500);
  }
  async function saveTheme() {
    const prev = (await chrome.storage.local.get("fgr:theme"))["fgr:theme"] || {};
    const next = { ...prev, ...found };
    if (JSON.stringify(next) !== JSON.stringify(prev)) chrome.storage.local.set({ "fgr:theme": next });
  }
  try {
    new PerformanceObserver((list) => list.getEntries().forEach((e) => noteResource(e.name))).observe({
      type: "resource",
      buffered: true,
    });
  } catch {
    /* PerformanceObserver unavailable */
  }

  // chess.com is a single-page app, so keep checking as the URL changes.
  update();
  setInterval(update, 1000);
})();
