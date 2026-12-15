// Classification badges: a square-cornered tile per class, coloured from good (cool) to bad (warm).
export const COLORS = {
  brilliant: "#9b5de5",
  great: "#3a86ff",
  best: "#139a5b",
  excellent: "#35b779",
  good: "#6f9d8a",
  book: "#6d7fa3",
  inaccuracy: "#e6a700",
  mistake: "#ef7a1a",
  miss: "#d6457a",
  blunder: "#d62f2f",
  forced: "#7c8594",
};

// Glyph colour per class (dark on the light amber tile so "?!" stays readable).
const INK = { inaccuracy: "#2a1d00" };

const text = (s, size = 11.5, spacing = -1) =>
  `<text x="12" y="16.3" text-anchor="middle" font-size="${size}" font-weight="800" letter-spacing="${spacing}">${s}</text>`;
const stroke = (d, w = 2.3) =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="butt" stroke-linejoin="miter"/>`;

const GLYPH = {
  brilliant: text("!!"),
  great: text("!", 13, 0),
  // a target: the engine's first choice
  best: `<circle cx="12" cy="12" r="5.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.1"/>`,
  // two ticks: nearly as good as the top move
  excellent: stroke("M5.6 12.6l2.6 2.6 5-5.4M11.2 14.6l.6.6 5.6-6", 2),
  good: stroke("M7.6 12.4l2.9 2.9 5.9-6.2", 2.2),
  book: stroke("M6 7.4c2.1-.7 4.2-.5 6 .9 1.8-1.4 3.9-1.6 6-.9v9.3c-2.1-.7-4.2-.5-6 .9-1.8-1.4-3.9-1.6-6-.9zM12 8.3v9.3", 1.5),
  inaccuracy: text("?!", 11, -0.5),
  mistake: text("?", 13, 0),
  // the target, crossed out: the chance to punish was there and went unused
  miss: `<circle cx="12" cy="12" r="5.6" fill="none" stroke="currentColor" stroke-width="2"/>${stroke("M7.2 16.8l9.6-9.6", 2)}`,
  blunder: text("??"),
  forced: stroke("M6.5 12h9M12.5 8l4 4-4 4"),
};

export function iconSvg(cls) {
  const ink = INK[cls] || "#fff";
  return `<svg class="cls-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="1.5" width="21" height="21" rx="4.5" fill="${COLORS[cls]}" stroke="rgba(0,0,0,.28)" stroke-width="1"/><g fill="${ink}" color="${ink}" font-family="system-ui,Segoe UI,sans-serif">${GLYPH[cls]}</g></svg>`;
}
