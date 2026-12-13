// Adds a "Free Review" button to finished chess.com games (and Lichess games: see
// content/lichess.js for what's different there), pops up a review prompt when a
// game you're watching or playing ends, and remembers the user's board/piece theme so the
// review board can match it.
//
// Fair play: while a game is being played the extension makes no requests about it and changes
// nothing on the page. It waits until chess.com's own page shows the result (the result in the
// move list, or the game-over window), then confirms with chess.com that the game is finished.
// Games in progress are never read or analysed.
(() => {
  // Only one live copy per tab. The extension also injects this script into chess.com tabs that
  // were already open when it's installed or updated; a copy left over from a previous version
  // can't reach the extension any more, so it doesn't count.
  const live = (w) => {
    try {
      return !!(w && w.runtimeId === chrome.runtime.id && w.alive());
    } catch {
      return false;
    }
  };
  if (live(window.__fgrContent)) return;

  // On lichess.org, content/lichess.js (loaded first) supplies what differs there; everything
  // else below is shared. null on chess.com.
  const SITE = (location.hostname === "lichess.org" && window.__fgrLichessSite) || null;

  // UI text in the browser's language (_locales); the English fallback covers a copy whose
  // extension was reloaded and can't be reached any more. htm() escapes it for innerHTML.
  const tr = (key, english, ...subs) => {
    try {
      return chrome.i18n.getMessage(key, subs.map(String)) || english;
    } catch {
      return english;
    }
  };
  const htm = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const FREE_REVIEW = tr("btnFreeReview", "Free Review");

  const BTN_ID = "fgr-review-btn";
  const BOT_ROW_ID = "fgr-bot-review-row";
  const POP_ID = "fgr-review-pop";
  const OVERLAY_ID = "fgr-review-overlay";
  const EXT_ORIGIN = chrome.runtime.getURL("").replace(/\/$/, "");
  // Once the page shows a result, chess.com's game data can still say "not finished" for a moment
  // (its server catches up a little after the page, especially on time-outs): re-check quickly at
  // every second or so for half a minute, then back off.
  const RETRY_MS = [300, 300, 400, 500, 700, 1000, 1500];
  const retryDelay = (n) => (n <= RETRY_MS.length ? RETRY_MS[n - 1] : n < 25 ? 1500 : 5000);
  const JUST_ENDED_MS = 3 * 60 * 1000; // a game that ended this recently counts as "just finished"

  /**
   * { type: 'live'|'daily'|'computer'|null, id } for game URLs, else null. The id is the game's number or,
   * on pages like /analysis/game/live/<uuid>, its UUID: always the whole path segment
   * (matching only the digits at the start of a UUID once loaded an unrelated game).
   * Same rules as parseGamePath in core/chesscom.js.
   */
  const GAME_ID = "(\\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=/|$)";
  const GAME_PATHS = [
    [new RegExp(`/game/(live|daily|computer)/${GAME_ID}`, "i"), 1, 2],
    [new RegExp(`/(live|daily)/game/${GAME_ID}`, "i"), 1, 2],
    [new RegExp(`/game/${GAME_ID}`, "i"), 0, 1],
  ];
  function gameRef() {
    if (SITE) return SITE.gameRef();
    for (const [re, t, i] of GAME_PATHS) {
      const m = re.exec(location.pathname);
      if (m) return { type: t ? m[t].toLowerCase() : null, id: m[i].toLowerCase() };
    }
    return null;
  }

  // Bot games have their own ids. Keep the same key for old and new URLs of other games.
  const gameKey = (ref) => ref.type === "computer" ? `computer-${ref.id}` : ref.id;
  const finished = new Map(); // game key -> { endTime, result }
  const seenInProgress = new Set(); // games we saw being played during this page visit

  /** chess.com's page shows this game's result: the result row of the move list or the game-over window. */
  function pageShowsResult() {
    if (SITE) return SITE.pageShowsResult();
    return !!document.querySelector("#board-layout-sidebar .game-result, .move-list .game-result") || gameOverModalOpen();
  }
  /**
   * The game looks like it's being played: chess.com shows its move list but no result. Only
   * trusted after a few seconds, so a finished game that's still rendering isn't mistaken for one.
   */
  let unfinishedSince = 0;
  function looksInProgress() {
    if (pageShowsResult() || !(SITE ? SITE.hasMoveList() : document.querySelector(MOVE_LIST))) {
      unfinishedSince = 0;
      return false;
    }
    if (!unfinishedSince) unfinishedSince = Date.now();
    return Date.now() - unfinishedSince > 3000;
  }
  /** The two players' usernames as chess.com shows them, so the review can use the public API. */
  function pagePlayers() {
    if (SITE) return []; // Lichess games are fetched by id alone
    const names = ["#board-layout-player-top", "#board-layout-player-bottom"]
      .map((id) => document.querySelector(`${id} .cc-user-username-component, ${id} [data-test-element="user-tagline-username"]`))
      .map((el) => el && el.textContent.trim())
      .filter(Boolean);
    if (names.length < 2) {
      // "Chess: alice vs bob - … - Chess.com" (game pages) or "alice vs. bob | Analysis - Chess.com".
      const m = /^(?:Chess:\s*)?(\S+)\s+vs\.?\s+(\S+)/.exec(document.title);
      if (m) return [m[1], m[2]];
    }
    return names;
  }

  /** Returns { finished, endTime, result } or null if the game data couldn't be loaded. */
  async function gameStatus(ref) {
    const key = gameKey(ref);
    if (finished.has(key)) return { finished: true, ...finished.get(key) };
    if (SITE) {
      const s = await SITE.gameStatus(ref);
      if (s && s.finished) finished.set(key, { endTime: s.endTime, result: s.result });
      return s;
    }
    for (const t of ref.type ? [ref.type] : ["live", "daily"]) {
      try {
        const path = t === "computer" ? "/computer/callback" : `/callback/${t}`;
        const res = await fetch(`${path}/game/${ref.id}`, { credentials: "include", cache: "no-store" });
        if (!res.ok) continue;
        const json = await res.json();
        if (!json || !json.game) continue;
        const g = json.game;
        if (g.isFinished !== true) return { finished: false };
        const info = { endTime: typeof g.endTime === "number" ? g.endTime * 1000 : null, result: g.resultMessage || "" };
        finished.set(key, info);
        return { finished: true, ...info };
      } catch {
        /* network error: treat as unknown */
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- UI
  async function openReview(forceMode) {
    if (!alive()) return shutDown(); // the extension was reloaded: this copy can't open anything
    const ref = gameRef();
    if (!isFinishedHere(ref)) return;
    removePopup();
    const payload = { ...reviewPayload(), appearance: await captureAppearance() };
    const mode = forceMode || (await openMode());
    if (!isFinishedHere(ref)) return;
    if (mode === "overlay") {
      const wrap = await ensureOverlay(ref, payload);
      if (wrap && wrap.isConnected && isFinishedHere(ref)) revealOverlay(wrap);
      return;
    }
    chrome.runtime.sendMessage({ type: "open-review", payload, mode });
  }
  // "overlay" or "newtab" (anything else, such as the old "sametab", means the default: overlay).
  const openMode = async () => ((await chrome.storage.local.get("fgr:openMode"))["fgr:openMode"] === "newtab" ? "newtab" : "overlay");

  /**
   * The logged-in chess.com username, from the "Profile" link in chess.com's left sidebar, or
   * null when signed out. Used only to put the user's side at the bottom of the review; it's
   * stored locally (chrome.storage.local) and never sent anywhere.
   */
  function myUsername() {
    if (SITE) return SITE.myUsername();
    const a = document.querySelector('a.sidebar-link[href*="/member/"]');
    const m = a && /\/member\/([^/?#]+)/.exec(a.getAttribute("href") || "");
    return m ? decodeURIComponent(m[1]) : null;
  }
  /** What the review page needs: the game, who the user is, and how chess.com orients the board. */
  function reviewPayload() {
    const me = myUsername();
    if (me) chrome.storage.local.set({ [SITE ? SITE.meKey : "fgr:me"]: me });
    const board = document.querySelector("wc-chess-board, chess-board");
    const flipped = SITE ? SITE.boardFlipped() : !!(board && board.classList.contains("flipped"));
    return { url: location.href, me, players: pagePlayers(), flipped, confirmedFinished: true };
  }

  // ---- review overlay: the extension's review page in a frame over chess.com
  // When a game has just ended, the overlay is created hidden straight away so Stockfish starts
  // on the (finished) game before the user even clicks; "Free Review" then just reveals it.
  // Closing hides it, so reopening is instant; leaving the game page removes it.
  let savedOverflow = null;
  let overlayFor = null; // game key the overlay belongs to
  let pendingOverlay = null;
  function ensureOverlay(ref, payload) {
    const game = gameKey(ref);
    const existing = document.getElementById(OVERLAY_ID);
    if (existing && overlayFor === game) return existing;
    if (existing) closeOverlay(true);
    if (pendingOverlay?.game === game) return pendingOverlay.promise;

    // A click can arrive while the background is creating the hidden overlay. Both callers
    // get the same frame so the click can reveal it as soon as it's ready.
    const pending = { game };
    pendingOverlay = pending;
    pending.promise = chrome.runtime.sendMessage({ type: "prepare-review", payload })
      .then(({ key }) => {
        if (pendingOverlay !== pending || !isFinishedHere(ref)) return null;
        return buildOverlay(game, key);
      })
      .finally(() => {
        if (pendingOverlay === pending) pendingOverlay = null;
      });
    return pending.promise;
  }
  async function preloadOverlay(ref) {
    if ((await openMode()) !== "overlay") return;
    if ((await chrome.storage.local.get("fgr:preAnalyse"))["fgr:preAnalyse"] === false) return;
    const appearance = await captureAppearance();
    if (isFinishedHere(ref)) await ensureOverlay(ref, { ...reviewPayload(), appearance });
  }
  function revealOverlay(wrap) {
    if (!wrap.classList.contains("fgr-hidden")) return;
    wrap.classList.remove("fgr-hidden");
    wrap.removeAttribute("aria-hidden");
    savedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    focusReviewFrame(wrap.querySelector("iframe"));
  }
  async function focusReviewFrame(iframe) {
    iframe.focus();
    const appearance = await captureAppearance();
    if (!iframe.isConnected || !overlayOpen()) return;
    if (iframe.hasAttribute("data-fgr-loaded")) {
      iframe.contentWindow.postMessage({ type: "fgr-review-opened", appearance }, EXT_ORIGIN);
    }
  }
  /** Creates the overlay, hidden. */
  function buildOverlay(game, key) {
    overlayFor = game;
    const wrap = document.createElement("div");
    wrap.id = OVERLAY_ID;
    wrap.className = "fgr-hidden";
    wrap.setAttribute("aria-hidden", "true");
    wrap.innerHTML = `<div class="fgr-ov-frame">
        <iframe title="Free Chess Review" allow="clipboard-write"></iframe>
        <button type="button" class="fgr-ov-close" title="${htm(tr("closeReviewTip", "Close review (Esc)"))}" aria-label="${htm(tr("closeReview", "Close review"))}">&times;</button>
      </div>`;
    const iframe = wrap.querySelector("iframe");
    iframe.src = chrome.runtime.getURL("analysis/analysis.html") + "#" + key;
    iframe.addEventListener("load", () => {
      iframe.setAttribute("data-fgr-loaded", "");
      if (!wrap.classList.contains("fgr-hidden")) focusReviewFrame(iframe);
    });
    wrap.querySelector(".fgr-ov-close").addEventListener("click", () => closeOverlay());
    wrap.addEventListener("mousedown", (e) => { if (e.target === wrap) closeOverlay(); }); // click the backdrop
    document.body.appendChild(wrap);
    return wrap;
  }
  const overlayOpen = () => {
    const el = document.getElementById(OVERLAY_ID);
    return !!(el && !el.classList.contains("fgr-hidden"));
  };
  /** Hides the review (it keeps its place and its analysis). destroy === true removes it. */
  function closeOverlay(destroy) {
    const el = document.getElementById(OVERLAY_ID);
    if (!el) return;
    if (!el.classList.contains("fgr-hidden")) document.documentElement.style.overflow = savedOverflow || "";
    if (destroy === true) {
      el.remove();
      overlayFor = null;
    } else {
      el.classList.add("fgr-hidden");
      el.setAttribute("aria-hidden", "true");
      const iframe = el.querySelector("iframe");
      if (iframe.hasAttribute("data-fgr-loaded")) {
        iframe.contentWindow.postMessage({ type: "fgr-review-closed" }, EXT_ORIGIN);
      }
      window.focus();
    }
  }
  // A failed preload should get a fresh attempt when the user opens it.
  window.addEventListener("message", (e) => {
    if (e.origin !== EXT_ORIGIN || !e.data) return;
    const iframe = document.querySelector(`#${OVERLAY_ID} iframe`);
    if (!iframe || e.source !== iframe.contentWindow) return;
    if (e.data.type === "fgr-close") closeOverlay();
    if (e.data.type === "fgr-game-changed") overlayFor = null; // reopening rebuilds it for this page's game
    if (e.data.type === "fgr-load-failed" && !overlayOpen()) closeOverlay(true);
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && overlayOpen()) {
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
  // A gold star: catches the eye and sets "Free Review" apart from chess.com's white Game Review star.
  const BOLT = `<svg class="fgr-star" viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="fgr-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:#ffe08a"/><stop offset="1" style="stop-color:#f5a623"/></linearGradient></defs><path style="fill:url(#fgr-gold);stroke:#b97a0f;stroke-width:0.8px;stroke-linejoin:round" d="M12 2.6l2.83 5.73 6.32.92-4.57 4.46 1.08 6.29L12 17.03l-5.66 2.97 1.08-6.29L2.85 9.25l6.32-.92L12 2.6z"/></svg>`;
  const NATIVE_TITLE = tr("nativeTitle", "Free Chess Review extension: full Stockfish review that runs on your computer");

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
    b.removeAttribute("aria-label"); // else screen readers announce chess.com's "Game Review"
    b.removeAttribute("aria-labelledby");
    b.setAttribute(NATIVE_ATTR, "1");
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.title = NATIVE_TITLE;
    b.className = String(cta.className)
      .replace(/cc-button-primary(_\w+)?/, (_m, h) => "cc-button-secondary" + (h || ""))
      .replace(/\bgame-over-primary-cta\S*/g, "")
      .trim();
    b.classList.add("fgr-pop"); // entrance animation (content.css)
    const svg = b.querySelector("svg");
    if (svg) svg.outerHTML = BOLT;
    // Replace the label text, keeping chess.com's text wrappers.
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    const texts = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (/\S/.test(n.nodeValue) && !n.parentElement.closest("svg")) texts.push(n);
    }
    if (texts.length) texts.forEach((n, i) => (n.nodeValue = i === 0 ? FREE_REVIEW : ""));
    else b.append(FREE_REVIEW);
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

  // (Lichess has no game-over window: there our own prompt is used.)
  const gameOverModalOpen = () =>
    !SITE &&
    [...document.querySelectorAll('.game-over-modal-shell-buttons, [class*="game-over-modal"]')].some(
      (el) => el.getClientRects().length > 0
    );

  const MOVE_LIST = "wc-mode-swap-move-list, wc-simple-move-list, .move-list-component, .move-list";

  /**
   * Puts one "Free Review" in chess.com's sidebar. Never inside chess.com's game-over modal:
   * right under their "Game Review" it reads as part of their product and invites confusion.
   *  - chess.com shows a review button beside the move list: ours goes with it (a clone, so it
   *    matches their design exactly).
   *  - It doesn't (e.g. right after you finish a game): ours goes straight under the move list,
   *    built from chess.com's own button classes.
   * Returns true if it's showing.
   */
  function ensureNativeButton() {
    if (SITE) return ensureLichessButton();
    const cta = findReviewCtas().find((b) => !inGameOverModal(b) && b.getClientRects().length > 0);
    let anchor, build;
    if (cta) {
      // chess.com's review button may sit at the end of the scrolling move list, where anything
      // placed right under it is scrolled out of sight; then our row goes after the scrolling area.
      const scroller = scrollParent(cta);
      anchor = scroller || cta;
      build = () => (scroller ? inRow(makeNativeButton(cta)) : makeNativeButton(cta));
    } else {
      const list = [...document.querySelectorAll(MOVE_LIST)].find((l) => l.getClientRects().length > 0 && !l.closest(`#${OVERLAY_ID}`));
      if (!list) {
        removeNativeButtons();
        return null;
      }
      anchor = scrollParent(list) || list;
      build = () => {
        const b = makeOwnButton();
        return b && inRow(b);
      };
    }
    const next = anchor.nextElementSibling;
    const mine = next && next.hasAttribute(NATIVE_ATTR) ? next : null;
    document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n !== mine && !(mine && mine.contains(n)) && n.remove());
    if (mine) return true;
    const el = build();
    if (!el) return null;
    anchor.after(el);
    return true;
  }
  function inRow(btn) {
    const row = document.createElement("div");
    row.className = "fgr-native-row";
    row.setAttribute(NATIVE_ATTR, "row");
    btn.style.marginTop = "";
    row.append(btn);
    return row;
  }

  /** Keep bot reviews near the native CTA and outside the animated Play Bots panel. */
  function syncBotButton() {
    const sidebar = document.getElementById("board-layout-sidebar");
    const review = sidebar?.querySelector('.game-review-buttons-component a[class*="cc-button-primary"]');
    const controls = sidebar?.querySelector(".game-controls-controller-component, .game-icons-container-component");
    const besideReview = !!review?.getClientRects().length;
    const anchor = besideReview ? review : controls;
    let row = document.getElementById(BOT_ROW_ID);
    if (!anchor?.getClientRects().length) {
      row?.remove();
      showPill();
      return;
    }
    if (!row) {
      const button = makeOwnButton();
      if (!button) return showPill();
      button.classList.remove("fgr-pop");
      row = inRow(button);
      row.id = BOT_ROW_ID;
    }
    if (besideReview) {
      if (review.nextElementSibling !== row) review.after(row);
    } else if (controls.previousElementSibling !== row) {
      controls.before(row);
    }
    removeEl(BTN_ID);
  }

  /** A chess.com-style secondary button of our own, or null if chess.com's classes can't be found. */
  function makeOwnButton() {
    const h = ccHash();
    if (h == null) return null;
    const b = document.createElement("button");
    b.type = "button";
    b.className = ["component", "secondary", "xx-large", "full"].map((c) => `cc-button-${c}${h}`).join(" ") + " fgr-own fgr-pop";
    b.setAttribute(NATIVE_ATTR, "1");
    b.title = NATIVE_TITLE;
    b.innerHTML = `${BOLT}<span>${htm(FREE_REVIEW)}</span>`;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openReview();
    });
    return b;
  }
  /**
   * Lichess: one "Free Review" row at the end of the spot content/lichess.js picks (the controls
   * under the moves after a game, or the moves panel of a finished game's replay), styled after
   * Lichess's own buttons (content.css). Returns true if it's showing, null if there's no spot.
   */
  function ensureLichessButton() {
    const spot = SITE.buttonSpot();
    if (!spot) {
      removeNativeButtons();
      return null;
    }
    const mine = [...spot.children].find((n) => n.getAttribute(NATIVE_ATTR) === "row") || null;
    document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n !== mine && !(mine && mine.contains(n)) && n.remove());
    if (mine) return true;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fgr-li-btn fgr-pop";
    b.setAttribute(NATIVE_ATTR, "1");
    b.title = NATIVE_TITLE;
    b.innerHTML = `${BOLT}<span>${htm(FREE_REVIEW)}</span>`;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openReview();
    });
    const row = inRow(b);
    row.className = "fgr-li-row";
    spot.append(row);
    return true;
  }
  /** The nearest scrolling ancestor of el inside the sidebar, or null. */
  function scrollParent(el) {
    for (let p = el.parentElement, k = 0; p && k < 5; p = p.parentElement, k++) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.parentElement) return p;
    }
    return null;
  }
  const removeNativeButtons = () => document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n.remove());

  /** The build hash chess.com's button classes currently use (e.g. "_b359d5b"), or null. */
  function ccHash() {
    const any = document.querySelector('[class*="cc-button-component"]');
    const m = any && /cc-button-component(_\w+)?/.exec(any.className);
    return m ? m[1] || "" : null;
  }

  /** A short message in the corner (e.g. the toolbar icon was clicked during a game). */
  function showNotice(text) {
    removeEl("fgr-notice");
    const n = document.createElement("div");
    n.id = "fgr-notice";
    n.textContent = text;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 3500);
  }

  // Last-resort floating pill, only when chess.com shows no review button we can sit next to.
  function showPill() {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.className = SITE ? "fgr-pop fgr-site-lichess" : "fgr-pop";
    btn.type = "button";
    btn.title = NATIVE_TITLE;
    btn.innerHTML = `<span class="fgr-ic">${BOLT}</span>${htm(FREE_REVIEW)}`;
    btn.addEventListener("click", () => openReview()); // (not the event: openReview's argument is the open mode)
    document.body.appendChild(btn);
  }

  // ---------------------------------------------------------------- game-over pop-up (fallback)
  // Only used when chess.com's own game-over modal isn't there to hold our button.
  function placePopup(pop) {
    const board = SITE ? SITE.boardEl() : document.querySelector("wc-chess-board, chess-board");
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
    if (SITE) pop.className = "fgr-site-lichess"; // Lichess colours (content.css)
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", tr("reviewThisGame", "Review this game"));
    const h = ccHash();
    const goCls =
      h != null
        ? `cc-button-component${h} cc-button-primary${h} cc-button-x-large${h} cc-button-full${h}`
        : "fgr-go-fallback";
    pop.innerHTML = `
      <button type="button" class="fgr-x" aria-label="${htm(tr("close", "Close"))}">&times;</button>
      <div class="fgr-title">${htm(tr("gameOverTitle", "Game Over"))}</div>
      <div class="fgr-result"></div>
      <button type="button" class="fgr-go fgr-pop ${goCls}"><span class="fgr-ic">${BOLT}</span><span>${htm(FREE_REVIEW)}</span></button>
      <div class="fgr-by">${htm(tr("popupBy", "Free Chess Review · Stockfish on your computer"))}</div>
      <div class="fgr-links">
        <button type="button" class="fgr-later">${htm(tr("notNow", "Not now"))}</button>
        <button type="button" class="fgr-off">${htm(tr("dontShow", "Don't show after games"))}</button>
      </div>`;
    pop.querySelector(".fgr-result").textContent = result || tr("popupDefault", "See your accuracy, best moves and mistakes.");
    pop.querySelector(".fgr-go").addEventListener("click", () => openReview());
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
    // chess.com's own game-over modal is up: our button sits beside the move list instead.
    if (gameOverModalOpen()) return markPrompted(ref.id);
    const pref = (await chrome.storage.local.get("fgr:autoPopup"))["fgr:autoPopup"];
    if (pref === false) return;
    markPrompted(ref.id);
    showPopup(status.result);
  }

  // ---------------------------------------------------------------- main loop
  let lastGame = null; // game key (chess.com rewrites the URL as you browse moves)
  let lastCheck = 0;
  let retries = 0; // "not finished yet" answers for the current game
  let checking = false;
  let finishedHere = false; // the current game is confirmed finished
  function isFinishedHere(ref) {
    if (!ref || !finishedHere || gameKey(ref) !== lastGame) return false;
    const current = gameRef();
    return !!current && current.id === ref.id && current.type === ref.type;
  }
  function clearUi() {
    pendingOverlay = null;
    removeEl(BTN_ID);
    removePopup();
    removeNativeButtons();
    closeOverlay(true);
  }
  /**
   * Keep exactly one "Free Review" on screen (chess.com re-renders its panels often).
   * Our pop-up when chess.com shows no game-over modal of its own; otherwise the row under
   * chess.com's move list; the floating pill only if chess.com shows no review button at all.
   */
  function syncButtons(ref) {
    if (!finishedHere) return;
    if (ref.type === "computer") return syncBotButton();
    if (document.getElementById(POP_ID)) {
      // Our pop-up only stands in for chess.com's modal; if theirs appears, ours goes.
      if (!gameOverModalOpen()) {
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
      if (lastGame !== null) {
        lastGame = null;
        finishedHere = false;
        clearUi();
      }
      return;
    }
    const key = gameKey(ref);
    if (key !== lastGame) {
      // A different game (not just a different move or tab of the same one).
      lastGame = key;
      finishedHere = false;
      lastCheck = 0;
      retries = 0;
      clearUi();
    }
    syncButtons(ref);
    if (finishedHere || checking) return;
    // While the game is on, do nothing at all: no requests, no changes to the page.
    if (!pageShowsResult()) {
      if (looksInProgress()) seenInProgress.add(key);
      return;
    }
    if (Date.now() - lastCheck < (retries ? retryDelay(retries) : 0)) return;
    lastCheck = Date.now();
    checking = true;
    try {
      // chess.com's page says it's over; confirm with chess.com before showing anything.
      const status = await gameStatus(ref);
      const cur = gameRef();
      if (!status || !cur || gameKey(cur) !== key) return; // navigated away meanwhile
      if (!status.finished) {
        // Not over yet as far as chess.com's data goes (it lags the page, or a stale result row):
        // stay silent and ask again soon.
        retries++;
        setTimeout(() => alive() && update(), retryDelay(retries) + 20);
        return;
      }
      finishedHere = true;
      syncButtons(ref);
      // Only games that ended while (or just before) the user was here get a head start.
      if (seenInProgress.has(key) || (status.endTime && Date.now() - status.endTime < JUST_ENDED_MS)) {
        preloadOverlay(ref).catch(() => {}); // the button can still open the review
      }
      if (ref.type !== "computer") await maybePrompt(ref, status);
    } finally {
      checking = false;
    }
  }

  // From the toolbar popup: is there a finished game here, and "open it in a new tab".
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "game-status") sendResponse({ game: !!gameRef(), finished: finishedHere });
    if (msg.type === "review-in-tab") {
      if (gameRef() && finishedHere) openReview("newtab");
      sendResponse({ ok: true });
    }
  });

  // ---------------------------------------------------------------- theme detection
  // Read the selected theme from the same computed CSS variables the WebGL board uses.
  // Resource timing is not a preference: previews, preloads and cached downloads can all
  // arrive out of order, and newer themes use assets-themes.chess.com instead of the old CDN.
  const THEME_ASSET = /^https:\/\/(?:images\.chesscomfiles\.com\/chess-themes|assets-themes\.chess\.com\/image)\/[\w./%-]+$/;
  const cssThemeUrl = (value) => {
    const m = /^url\(\s*["']?([^"')]+)["']?\s*\)$/.exec((value || "").trim());
    return m && THEME_ASSET.test(m[1]) ? m[1] : null;
  };
  const cssThemeColor = (value) => {
    value = (value || "").trim();
    return /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i.test(value) ? value : null;
  };
  let themeQueue = Promise.resolve();
  let savedThemeJson = "";
  async function captureTheme() {
    if (SITE) return SITE.captureTheme();
    const el = document.querySelector("#board-single, wc-chess-board, chess-board");
    if (!el) return null;
    const cs = getComputedStyle(el);
    const boardUrl = cssThemeUrl(cs.getPropertyValue("--theme-board-style-image"));
    const pieces = {};
    for (const c of ["w", "b"]) {
      for (const t of ["p", "n", "b", "r", "q", "k"]) {
        const url = cssThemeUrl(cs.getPropertyValue(`--theme-piece-set-${c}${t}`));
        if (url) pieces[c + t] = url;
      }
    }
    // Never combine a partially loaded selection with pieces/boards from an older theme.
    if (!boardUrl || Object.keys(pieces).length !== 12) return null;
    const body = getComputedStyle(document.body);
    const theme = {
      boardUrl, pieces,
      light: cssThemeColor(cs.getPropertyValue("--theme-board-style-coordinate-color-light")),
      dark: cssThemeColor(cs.getPropertyValue("--theme-board-style-coordinate-color-dark")),
      // A plain background explicitly clears a previously selected background image.
      background: {
        image: cssThemeUrl(body.backgroundImage),
        color: cssThemeColor(body.backgroundColor),
        size: body.backgroundSize, repeat: body.backgroundRepeat, position: body.backgroundPosition,
      },
    };
    // Serialize this tab's writes; replace whole snapshots instead of racing read/merge/write.
    const saving = themeQueue.catch(() => {}).then(async () => {
      if (!alive()) return;
      const json = JSON.stringify(theme);
      if (json === savedThemeJson) return;
      const prev = (await chrome.storage.local.get("fgr:theme"))["fgr:theme"];
      if (json !== JSON.stringify(prev)) await chrome.storage.local.set({ "fgr:theme": theme });
      savedThemeJson = json;
    });
    themeQueue = saving;
    await saving;
    return theme;
  }
  async function captureAppearance() {
    const value = await captureTheme();
    return value ? { site: SITE ? "lichess" : "chesscom", value } : null;
  }

  // ---------------------------------------------------------------- lifetime
  // When the extension is reloaded or updated, this copy of the script keeps running in tabs
  // that were already open, but its connection to the extension is gone: every chrome.* call
  // then throws "Extension context invalidated". So each tick checks first, and an orphaned
  // copy removes what it added and stops. (Refreshing the tab loads the new copy.)
  const timers = [];
  let observer = null;
  const alive = () => {
    try {
      return !!chrome.runtime.id;
    } catch {
      return false;
    }
  };
  function shutDown() {
    timers.forEach(clearInterval);
    if (observer) observer.disconnect();
    removeEl(BTN_ID);
    removePopup();
    removeNativeButtons();
    closeOverlay(true);
  }
  /** Runs fn on a timer while the extension is connected; errors from a lost connection are swallowed. */
  function every(ms, fn) {
    const tick = async () => {
      if (!alive()) return shutDown();
      try {
        await fn();
      } catch (e) {
        if (!alive()) return shutDown();
        throw e;
      }
    };
    tick();
    timers.push(setInterval(tick, ms));
  }

  window.__fgrContent = { runtimeId: chrome.runtime.id, alive };

  // chess.com is a single-page app, so keep checking as the URL changes.
  every(1000, update);
  // ...and react straight away when chess.com draws something (e.g. the result), not on the next tick.
  // Cheap while a game is on: update() only reads the page then.
  let pending = false;
  if (alive()) observer = new MutationObserver(() => {
    if (pending || (finishedHere && gameRef()?.type !== "computer")) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      if (!alive()) return shutDown();
      update().catch(() => {});
    }, 100);
  });
  if (observer) observer.observe(document.documentElement, { childList: true, subtree: true });
  every(1000, captureTheme); // also catches stylesheet loads, cached assets and SPA theme changes
})();
