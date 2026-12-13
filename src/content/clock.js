// Low-time warning (off unless turned on in the toolbar popup). While your own clock is running
// and shows the chosen number of seconds or less, it warns you once a second: a red flash around
// the screen, the number popping up over the board, and/or a spoken countdown.
//
// Fair play: this reads only the time on your own clock as the site already shows it. It makes no
// requests, never looks at the moves or the position, and tells you nothing the clock doesn't.
(() => {
  const live = (w) => {
    try {
      return !!(w && w.runtimeId === chrome.runtime.id && w.alive());
    } catch {
      return false;
    }
  };
  if (live(window.__fgrClock)) return;

  const LICHESS = location.hostname === "lichess.org";
  const FLASH_ID = "fgr-lowtime-flash";
  const NUM_ID = "fgr-lowtime-num";
  const MIN = 3;
  const MAX = 15;
  const KEYS = ["fgr:lowTime", "fgr:lowTimeAt", "fgr:lowTimeFlash", "fgr:lowTimeNumber", "fgr:lowTimeVoice"];
  let cfg = { on: false, at: 10, flash: true, number: false, voice: false };

  const alive = () => {
    try {
      return !!chrome.runtime.id;
    } catch {
      return false;
    }
  };
  function readCfg(s) {
    const at = Number(s["fgr:lowTimeAt"]);
    cfg = {
      on: s["fgr:lowTime"] === true,
      at: Number.isFinite(at) ? Math.min(MAX, Math.max(MIN, Math.round(at))) : 10,
      flash: s["fgr:lowTimeFlash"] !== false,
      number: s["fgr:lowTimeNumber"] === true,
      voice: s["fgr:lowTimeVoice"] === true,
    };
  }
  chrome.storage.local.get(KEYS).then(readCfg).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !KEYS.some((k) => k in changes)) return;
    chrome.storage.local.get(KEYS).then(readCfg).catch(() => {});
  });

  /** Seconds left from clock text like "0:09.8", "00:09", "1:02:03" or "9.8"; null if it isn't a clock. */
  function parseClock(text) {
    const s = String(text || "").replace(/\s+/g, "");
    let m = /^(?:(\d+):)?(\d+):(\d{1,2})(?:[.,](\d+))?$/.exec(s);
    if (m) return (Number(m[1]) || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number("0." + m[4]) : 0);
    m = /^(\d+)[.,](\d+)$/.exec(s);
    return m ? Number(m[1]) + Number("0." + m[2]) : null;
  }

  const norm = (s) => String(s || "").trim().toLowerCase();
  /** The signed-in username, or null. */
  function me() {
    if (LICHESS) {
      const b = document.body;
      return norm((b && (b.dataset.username || b.dataset.user)) || (document.querySelector("#user_tag") || {}).textContent) || null;
    }
    const a = document.querySelector('a.sidebar-link[href*="/member/"]');
    const m = a && /\/member\/([^/?#]+)/.exec(a.getAttribute("href") || "");
    return m ? norm(decodeURIComponent(m[1])) : null;
  }
  /** The player shown at the bottom of the board is you (or you're signed out, so assume it). */
  function bottomIsMe() {
    const name = me();
    if (!name) return true;
    if (LICHESS) {
      const el = document.querySelector(".ruser-bottom .user-link, .ruser-bottom");
      return !el || norm(el.textContent).split(/\s+/).includes(name);
    }
    const el = document.querySelector(
      '#board-layout-player-bottom .cc-user-username-component, #board-layout-player-bottom [data-test-element="user-tagline-username"]'
    );
    return !el || norm(el.textContent) === name;
  }

  /** { seconds, running } for your (bottom) clock, or null when there's no clock you're playing on. */
  function myClock() {
    let el, running, text;
    if (LICHESS) {
      el = document.querySelector("main.round .rclock.rclock-bottom");
      if (!el) return null;
      running = el.classList.contains("running");
      text = (el.querySelector(".time") || el).textContent;
    } else {
      el = document.querySelector(".clock-component.clock-bottom, #board-layout-player-bottom .clock-component");
      if (!el) return null;
      running = el.classList.contains("clock-player-turn");
      text = (el.querySelector(".clock-time-monospace") || el).textContent;
    }
    const seconds = parseClock(text);
    if (seconds == null || !bottomIsMe()) return null;
    return { seconds, running };
  }

  // ---- the warnings
  function flash() {
    let el = document.getElementById(FLASH_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = FLASH_ID;
      document.documentElement.appendChild(el);
    }
    el.classList.remove("fgr-go");
    void el.offsetWidth; // restart the animation
    el.classList.add("fgr-go");
  }
  function popNumber(n) {
    let el = document.getElementById(NUM_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = NUM_ID;
      document.documentElement.appendChild(el);
    }
    const board = document.querySelector(LICHESS ? "main.round cg-container, main.round cg-board" : "wc-chess-board, chess-board");
    const r = board && board.getBoundingClientRect();
    const [x, y] = r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : [innerWidth / 2, innerHeight / 2];
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.textContent = String(n);
    el.classList.remove("fgr-go");
    void el.offsetWidth;
    el.classList.add("fgr-go");
  }
  let lang = "en";
  try {
    lang = chrome.i18n.getUILanguage() || "en";
  } catch {
    /* default */
  }
  function speak(n) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel(); // never fall behind the clock
    const u = new SpeechSynthesisUtterance(String(n));
    u.lang = lang;
    u.rate = 1.4;
    speechSynthesis.speak(u);
  }
  function warn(n) {
    if (cfg.flash) flash();
    if (cfg.number) popNumber(n);
    if (cfg.voice) speak(n);
  }

  // Once per whole second while your clock runs at or under the limit. Pausing (your opponent's
  // turn) starts the count again, so you're reminded each time your clock starts.
  let last = null;
  const timer = setInterval(() => {
    if (!alive()) {
      clearInterval(timer);
      return;
    }
    const c = cfg.on ? myClock() : null;
    if (!c || !c.running || c.seconds > cfg.at || c.seconds <= 0) {
      last = null;
      return;
    }
    const n = Math.ceil(c.seconds);
    if (n === last) return;
    last = n;
    warn(n);
  }, 100);

  window.__fgrClock = { runtimeId: chrome.runtime.id, alive };
})();
