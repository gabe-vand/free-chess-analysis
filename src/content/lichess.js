// Lichess support for the content script. Loaded just before content/content.js on lichess.org;
// content.js does all the work (button, game-over prompt, overlay, background start) and asks
// this adapter only for what differs on Lichess: which game the page shows, whether the page
// shows its result, where the button goes, and Lichess's own game data.
//
// Fair play is the same as on chess.com: while a game is being played nothing is requested and
// nothing on the page changes. Once Lichess's page shows the result, Lichess's game export API
// is asked whether the game is over ("status" other than "created"/"started"); only then does
// "Free Review" appear. Moves are never read from the page.
(() => {
  // Lichess game ids are 8 letters/digits; a player's own link adds 4 more (/<id><playerId>).
  // Same rules as parseLichessPath in core/lichess.js.
  const GAME_PATH = /^\/(?:game\/)?([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/;
  const NOT_GAMES = new Set(["analysis", "training", "practice", "streamer", "insights", "tutorial", "calendar", "external", "features", "download", "timeline", "accounts"]);
  const ONGOING = new Set(["created", "started"]);
  const ASSET_HOST = /^https:\/\/(lichess1?\.org)\//;
  const $ = (s) => document.querySelector(s);
  const visible = (el) => !!(el && el.getClientRects().length > 0);

  // The game page: the playing/watching view (main.round) or the replay of a finished game
  // (main.analyse). Lichess renders both server-side, so they're there at document_idle.
  const gameMain = () => $("main.round, main.analyse");

  function gameRef() {
    const m = GAME_PATH.exec(location.pathname);
    if (!m || NOT_GAMES.has(m[1].toLowerCase()) || !gameMain()) return null;
    return { type: null, id: m[1] };
  }

  /** Lichess's page shows the result: under the move list (round) or at the end of the moves (replay). */
  const pageShowsResult = () => !!$("main.round .result-wrap, main.analyse .analyse__moves .result");
  /** The move list is there (used to notice a game being played, which then counts as "just ended"). */
  const hasMoveList = () => !!$("main.round rm6, main.analyse .analyse__moves");

  // The result line in the game-over prompt, in the browser's language (_locales; English fallback).
  const tr = (key, english, ...subs) => {
    try {
      return chrome.i18n.getMessage(key, subs.map(String)) || english;
    } catch {
      return english;
    }
  };
  const STATUS_TEXT = { mate: "checkmate", resign: "resignation", outoftime: "timeout", timeout: "abandonment", cheat: "fair-play violation" };
  const STATUS_KEY = { mate: "liWonMate", resign: "liWonResign", outoftime: "liWonTime", timeout: "liWonAbandon", cheat: "liWonCheat" };
  function resultText(g) {
    if (g.status === "aborted") return tr("liAborted", "Game aborted");
    if (g.winner) {
      const p = (g.players && g.players[g.winner]) || {};
      const who =
        (p.user && p.user.name) ||
        (p.aiLevel ? tr("liStockfishLevel", `Stockfish level ${p.aiLevel}`, p.aiLevel) : g.winner === "white" ? tr("white", "White") : tr("black", "Black"));
      return STATUS_TEXT[g.status] ? tr(STATUS_KEY[g.status], `${who} won by ${STATUS_TEXT[g.status]}`, who) : tr("liWon", `${who} won`, who);
    }
    return g.status === "stalemate" ? tr("liStalemate", "Draw by stalemate") : tr("liDraw", "Draw");
  }

  /** { finished, endTime, result } from Lichess's game export API (status only, no moves), or null. */
  async function gameStatus(ref) {
    try {
      const q = "moves=false&tags=false&clocks=false&evals=false&opening=false&pgnInJson=false";
      const res = await fetch(`/game/export/${encodeURIComponent(ref.id)}?${q}`, {
        headers: { Accept: "application/json" },
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return null;
      const g = await res.json();
      if (!g || typeof g.status !== "string") return null;
      if (ONGOING.has(g.status)) return { finished: false };
      return { finished: true, endTime: typeof g.lastMoveAt === "number" ? g.lastMoveAt : null, result: resultText(g) };
    } catch {
      return null; // network error: unknown
    }
  }

  /**
   * The logged-in Lichess username (Lichess puts it on <body data-username>), or null when
   * signed out. Only used to put the user's side at the bottom of the review; kept locally.
   */
  function myUsername() {
    const b = document.body;
    const name = (b && (b.dataset.username || b.dataset.user)) || ($("#user_tag") && $("#user_tag").textContent.trim());
    return name || null;
  }

  const boardEl = () => $("main .main-board .cg-wrap") || $(".cg-wrap");
  const boardFlipped = () => {
    const w = boardEl();
    return !!(w && w.classList.contains("orientation-black"));
  };

  /**
   * Where "Free Review" goes: after a game you played, at the end of the controls under the
   * moves (with Rematch / New opponent / Analysis board); on a finished game's replay page, at the
   * bottom of the moves panel. null if neither is on screen (then the floating button is used).
   */
  function buttonSpot() {
    const round = $("main.round .rcontrols");
    if (visible(round)) return round;
    const tools = $("main.analyse .analyse__tools");
    if (visible(tools)) return tools;
    return null;
  }

  // ---- theme: the user's Lichess board and pieces (2D only), for the review board
  const ROLES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const cssUrl = (v) => {
    const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(v || "");
    if (!m) return null;
    try {
      const u = new URL(m[1], location.href).href;
      return ASSET_HOST.test(u) ? u : null;
    } catch {
      return null;
    }
  };
  const cssColor = (v) => {
    v = (v || "").trim();
    return /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i.test(v) ? v : null;
  };
  let lastTheme = "";
  async function captureTheme() {
    const cg = $(".is2d cg-board");
    if (!cg) return;
    const theme = {
      board: document.body.dataset.board || null,
      pieceSet: document.body.dataset.pieceSet || null,
      boardUrl: cssUrl(getComputedStyle(cg, "::before").backgroundImage) || cssUrl(getComputedStyle(cg).backgroundImage),
    };
    const coords = $(".is2d coords");
    if (coords) {
      const cs = getComputedStyle(coords);
      theme.light = cssColor(cs.getPropertyValue("---cg-ccw"));
      theme.dark = cssColor(cs.getPropertyValue("---cg-ccb"));
    }
    // Lichess sets its piece images as variables (---white-pawn: url(...)): on :root at page load,
    // then on <body> when the user picks another set, so read them where <body> sees them.
    const root = getComputedStyle(document.body);
    const pieces = {};
    for (const c of ["w", "b"]) {
      for (const [t, role] of Object.entries(ROLES)) {
        const u = cssUrl(root.getPropertyValue(`---${c === "w" ? "white" : "black"}-${role}`));
        if (u) pieces[c + t] = u;
      }
    }
    if (Object.keys(pieces).length === 12) theme.pieces = pieces;
    if (!theme.boardUrl && !theme.pieces) return;
    const json = JSON.stringify(theme);
    if (json !== lastTheme) {
      await chrome.storage.local.set({ "fgr:themeLichess": theme });
      lastTheme = json;
    }
    return theme;
  }

  window.__fgrLichessSite = {
    name: "lichess",
    meKey: "fgr:meLichess",
    gameRef,
    pageShowsResult,
    hasMoveList,
    gameStatus,
    myUsername,
    boardEl,
    boardFlipped,
    buttonSpot,
    captureTheme,
  };
})();
