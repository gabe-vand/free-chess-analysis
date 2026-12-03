// UI strings in the browser's language, from _locales/<lang>/messages.json via chrome.i18n.
// Outside the extension (the review page served over plain http for QA) chrome.i18n isn't there,
// so the English messages are loaded and substituted the same way.
//
//   t("bestWasBest", "<b>Nf3</b>")   -> "<b>Nf3</b> was the best move"
//
// Static pages mark their text instead (no inline scripts, for the CSP); applyI18n() fills it in:
//   data-i18n="key"             textContent
//   data-i18n-html="key"        innerHTML (our own messages only)
//   data-i18n-title / -placeholder / -aria-label="key"   that attribute
// The HTML keeps the English text, so a page is readable before (or without) this script.
// Importing this module applies it to the document once.

const native = typeof chrome !== "undefined" && chrome.i18n && chrome.i18n.getMessage ? chrome.i18n : null;

let english = {};
if (!native) {
  try {
    english = await (await fetch(new URL("./_locales/en/messages.json", import.meta.url))).json();
  } catch {
    /* no strings: t() returns the keys */
  }
}

/** Substitutes like chrome.i18n: $NAME$ -> the placeholder's content ($1..$9) -> subs[n-1]. */
function fromEnglish(key, subs) {
  const e = english[key];
  if (!e) return key;
  const ph = {};
  for (const [n, v] of Object.entries(e.placeholders || {})) ph[n.toLowerCase()] = v.content;
  return e.message
    .replace(/\$([A-Za-z0-9_@]+)\$/g, (m, n) => (ph[n.toLowerCase()] != null ? ph[n.toLowerCase()] : m))
    .replace(/\$\$|\$([1-9])/g, (m, n) => (m === "$$" ? "$" : subs[n - 1] != null ? subs[n - 1] : ""));
}

/** The message for key in the UI language, with substitutions (strings or numbers) for its placeholders. */
export function t(key, ...subs) {
  subs = subs.map(String);
  if (native) return native.getMessage(key, subs) || key;
  return fromEnglish(key, subs);
}

/** Fills in the data-i18n* text and attributes under root (see the top of this file). */
export function applyI18n(root = document) {
  if (!native) return; // the HTML already holds the English text
  root.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  root.querySelectorAll("[data-i18n-html]").forEach((el) => (el.innerHTML = t(el.dataset.i18nHtml)));
  for (const attr of ["title", "placeholder", "aria-label"]) {
    root.querySelectorAll(`[data-i18n-${attr}]`).forEach((el) => el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`))));
  }
  if (root === document) document.documentElement.lang = t("langCode");
}

if (typeof document !== "undefined") applyI18n();
