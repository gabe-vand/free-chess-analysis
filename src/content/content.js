// Adds a "Free Review" button to finished chess.com games, and remembers the user's
// board/piece theme so the review board can match it.
//
// Fair play: the button only appears once chess.com's own game data says the game is
// over. Games in progress are never read or analysed.
(() => {
  const BTN_ID = "fgr-review-btn";
  const RECHECK_MS = 15000;

  /** { type: 'live'|'daily'|null, id } for game URLs, else null. */
  function gameRef() {
    const p = location.pathname;
    let m = p.match(/\/game\/(live|daily)\/(\d+)/) || p.match(/\/(live|daily)\/game\/(\d+)/);
    if (m) return { type: m[1], id: m[2] };
    m = p.match(/\/game\/(\d+)/);
    return m ? { type: null, id: m[1] } : null;
  }

  const finishedCache = new Map(); // id -> true (finished games never change back)
  async function isFinished(ref) {
    if (finishedCache.get(ref.id)) return true;
    for (const t of ref.type ? [ref.type] : ["live", "daily"]) {
      try {
        const res = await fetch(`/callback/${t}/game/${ref.id}`, { credentials: "include" });
        if (!res.ok) continue;
        const json = await res.json();
        if (json && json.game) {
          const done = json.game.isFinished === true;
          if (done) finishedCache.set(ref.id, true);
          return done;
        }
      } catch {
        /* network error: treat as not finished */
      }
    }
    return false;
  }

  function removeButton() {
    const b = document.getElementById(BTN_ID);
    if (b) b.remove();
  }

  function showButton() {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = "Analyse this finished game with Stockfish (free, runs locally)";
    btn.innerHTML = '<span class="fgr-dot"></span>Free Review';
    btn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "open-review", payload: { url: location.href } });
    });
    document.body.appendChild(btn);
  }

  let lastUrl = null;
  let lastCheck = 0;
  let checking = false;
  async function update() {
    const ref = gameRef();
    if (!ref) {
      lastUrl = location.href;
      return removeButton();
    }
    const urlChanged = location.href !== lastUrl;
    if (urlChanged) removeButton();
    const due = urlChanged || (!document.getElementById(BTN_ID) && Date.now() - lastCheck > RECHECK_MS);
    if (!due || checking) return;
    lastUrl = location.href;
    lastCheck = Date.now();
    checking = true;
    try {
      const done = await isFinished(ref);
      // Only show it if we're still on the same game.
      if (done && gameRef() && gameRef().id === ref.id) showButton();
    } finally {
      checking = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "collect") sendResponse({ url: location.href });
  });

  // Detect the user's chess.com board + piece theme. chess.com draws the board with
  // WebGL, so instead of reading CSS we watch which theme images the page downloads.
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
