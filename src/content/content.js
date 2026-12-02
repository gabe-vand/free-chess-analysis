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

  // ---------------------------------------------------------------- chess.com-native buttons
  // chess.com's components use CSS-module classes with a build hash (cc-button-primary_b359d5b).
  // We never hard-code them: we clone chess.com's own "Game Review" button at runtime and turn
  // the copy into a secondary "Free Review" button, so it matches whatever their current design is.
  const NATIVE_ATTR = "data-fgr-native";
  const BOLT = `<svg viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M13.2 2.2 4.6 13.1c-.4.5 0 1.2.6 1.2h5.1l-1.1 7c-.1.7.8 1.1 1.2.5l8.6-10.9c.4-.5 0-1.2-.6-1.2h-5.1l1.1-7c.1-.7-.8-1.1-1.2-.5Z"/></svg>`;
  const NATIVE_TITLE = "Free Game Review extension: full Stockfish review that runs on your computer";

  /** chess.com's own review buttons: in the game-over modal and under the move list. */
  function findReviewCtas() {
    return [...document.querySelectorAll('a[class*="cc-button-primary"], button[class*="cc-button-primary"]')].filter(
      (b) =>
        !b.hasAttribute(NATIVE_ATTR) &&
        !b.closest(`#${POP_ID}, #${BTN_ID}, [${NATIVE_ATTR}]`) && // never our own UI
        b.parentElement &&
        (/review/i.test(b.textContent) ||
          b.parentElement.classList.contains("game-over-modal-shell-buttons") ||
          !!b.querySelector('svg[data-glyph="move-circle-best"], svg[data-glyph="circle-fill-star"]'))
    );
  }

  function makeNativeButton(cta) {
    const b = cta.cloneNode(true);
    b.removeAttribute("href");
    b.removeAttribute("id");
    b.removeAttribute("data-cy");
    b.setAttribute(NATIVE_ATTR, "1");
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.title = NATIVE_TITLE;
    b.className = String(cta.className)
      .replace(/cc-button-primary(_\w+)?/, (_m, h) => "cc-button-secondary" + (h || ""))
      .replace(/\bgame-over-primary-cta\S*/g, "")
      .trim();
    const svg = b.querySelector("svg");
    if (svg) svg.outerHTML = BOLT;
    // Replace the label text, keeping chess.com's text wrappers.
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    const texts = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (/\S/.test(n.nodeValue) && !n.parentElement.closest("svg")) texts.push(n);
    }
    if (texts.length) texts.forEach((n, i) => (n.nodeValue = i === 0 ? "Free Review" : ""));
    else b.append("Free Review");
    const go = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openReview();
    };
    b.addEventListener("click", go);
    b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && go(e));
    // The modal stacks its buttons with a gap; elsewhere add our own spacing.
    const ps = getComputedStyle(cta.parentElement);
    if (!(ps.display.includes("flex") && ps.flexDirection === "column" && parseFloat(ps.rowGap) > 0)) {
      b.style.marginTop = "8px";
    }
    return b;
  }

  const inGameOverModal = (el) =>
    !!el.closest('.game-over-modal-shell-buttons, [class*="game-over-modal"], .modal-game-over-component');

  /**
   * Puts exactly one "Free Review" next to one chess.com review button: the game-over modal's
   * when it's open, otherwise the one under the move list. Returns where it went, or null.
   */
  function ensureNativeButton() {
    const ctas = findReviewCtas().filter((b) => b.offsetParent !== null || inGameOverModal(b));
    const cta = ctas.find(inGameOverModal) || ctas[0];
    if (!cta) {
      removeNativeButtons();
      return null;
    }
    const next = cta.nextElementSibling;
    const mine = next && next.hasAttribute(NATIVE_ATTR) ? next : null;
    document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n !== mine && n.remove());
    if (!mine) cta.after(makeNativeButton(cta));
    return inGameOverModal(cta) ? "modal" : "page";
  }
  const removeNativeButtons = () => document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n.remove());

  /** The build hash chess.com's button classes currently use (e.g. "_b359d5b"), or null. */
  function ccHash() {
    const any = document.querySelector('[class*="cc-button-component"]');
    const m = any && /cc-button-component(_\w+)?/.exec(any.className);
    return m ? m[1] || "" : null;
  }

  // Last-resort floating pill, only when chess.com shows no review button we can sit next to.
  function showPill() {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = NATIVE_TITLE;
    btn.innerHTML = `<span class="fgr-ic">${BOLT}</span>Free Review`;
    btn.addEventListener("click", openReview);
    document.body.appendChild(btn);
  }

  // ---------------------------------------------------------------- game-over pop-up (fallback)
  // Only used when chess.com's own game-over modal isn't there to hold our button.
  function placePopup(pop) {
    const board = document.querySelector("wc-chess-board, chess-board");
    const r = board && board.getBoundingClientRect();
    if (r && r.width > 200) {
      pop.style.left = `${r.left + r.width / 2}px`;
      pop.style.top = `${r.top + r.height / 2}px`;
      pop.classList.remove("fgr-docked");
    } else {
      pop.style.left = pop.style.top = "";
      pop.classList.add("fgr-docked");
    }
  }
  function showPopup(result) {
    if (document.getElementById(POP_ID)) return;
    const pop = document.createElement("div");
    pop.id = POP_ID;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Review this game");
    const h = ccHash();
    const goCls =
      h != null
        ? `cc-button-component${h} cc-button-primary${h} cc-button-x-large${h} cc-button-full${h}`
        : "fgr-go-fallback";
    pop.innerHTML = `
      <button type="button" class="fgr-x" aria-label="Close">&times;</button>
      <div class="fgr-title">Game Over</div>
      <div class="fgr-result"></div>
      <button type="button" class="fgr-go ${goCls}"><span class="fgr-ic">${BOLT}</span><span>Free Review</span></button>
      <div class="fgr-by">Free Game Review · Stockfish on your computer</div>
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
    placePopup(pop);
    document.body.appendChild(pop);
    removeNativeButtons();
    removeEl(BTN_ID);
  }
  window.addEventListener("resize", () => {
    const pop = document.getElementById(POP_ID);
    if (pop) placePopup(pop);
  });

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
    // chess.com's own game-over modal is already on screen with our button in it.
    if (ensureNativeButton() === "modal") return markPrompted(ref.id);
    const pref = (await chrome.storage.local.get("fgr:autoPopup"))["fgr:autoPopup"];
    if (pref === false) return;
    markPrompted(ref.id);
    showPopup(status.result);
  }

  // ---------------------------------------------------------------- main loop
  let lastUrl = null;
  let lastCheck = 0;
  let checking = false;
  let finishedHere = false; // the current game is confirmed finished
  function clearUi() {
    removeEl(BTN_ID);
    removePopup();
    removeNativeButtons();
    closeOverlay();
  }
  /**
   * Keep exactly one "Free Review" on screen (chess.com re-renders its panels often).
   * Priority: chess.com's game-over modal > our pop-up > under chess.com's move list > pill.
   */
  function syncButtons() {
    if (!finishedHere) return;
    const popupOpen = !!document.getElementById(POP_ID);
    if (popupOpen) {
      // If chess.com opens its own game-over modal, our button moves into it and the pop-up goes.
      const modalCta = findReviewCtas().find(inGameOverModal);
      if (!modalCta) {
        removeNativeButtons();
        removeEl(BTN_ID);
        return;
      }
      removePopup();
    }
    if (ensureNativeButton()) removeEl(BTN_ID);
    else showPill();
  }
  async function update() {
    const ref = gameRef();
    if (!ref) {
      lastUrl = location.href;
      finishedHere = false;
      clearUi();
      return;
    }
    const urlChanged = location.href !== lastUrl;
    if (urlChanged) {
      finishedHere = false;
      clearUi();
    }
    syncButtons();
    const due = urlChanged || (!finishedHere && Date.now() - lastCheck > POLL_MS);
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
      finishedHere = true;
      syncButtons();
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
  // chess.com paints the user's chosen page background on <body class="theme-background">.
  const BG_PREFIX = "https://images.chesscomfiles.com/chess-themes/backgrounds/";
  function captureBackground() {
    if (!document.body || !document.body.classList.contains("theme-background")) return;
    const cs = getComputedStyle(document.body);
    const m = /url\("?([^")]+)"?\)/.exec(cs.backgroundImage);
    const url = m ? m[1].split("?")[0] : null;
    const image = url && url.startsWith(BG_PREFIX) ? url : null;
    const color = /^rgba?\([\d.,\s]+\)$/.test(cs.backgroundColor) ? cs.backgroundColor : null;
    if (!image && !color) return;
    const bg = { image, color, size: cs.backgroundSize, repeat: cs.backgroundRepeat, position: cs.backgroundPosition };
    const dark = document.documentElement.classList.contains("dark-mode");
    if (JSON.stringify(bg) === JSON.stringify(found.background) && dark === found.dark) return;
    found.background = bg;
    found.dark = dark;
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
  captureBackground();
  setInterval(captureBackground, 5000);
})();
