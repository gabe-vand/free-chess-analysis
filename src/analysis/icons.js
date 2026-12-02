// Classification badges: our own simple round icons, in our own colour scheme.
export const COLORS = {
  brilliant: "#1ba3d6",
  great: "#8b7cf0",
  best: "#2fae78",
  excellent: "#67c29a",
  good: "#8fa79b",
  book: "#9a7b63",
  inaccuracy: "#e3b341",
  mistake: "#e57a35",
  miss: "#d9608f",
  blunder: "#c9343f",
  forced: "#8a8f98",
};

const GLYPH = {
  brilliant: `<text x="12" y="16.3" text-anchor="middle" font-size="11.5" font-weight="800" letter-spacing="-1">!!</text>`,
  great: `<text x="12" y="16.5" text-anchor="middle" font-size="13" font-weight="800">!</text>`,
  best: `<path d="M12 5.2l2.05 4.3 4.7.6-3.45 3.25.87 4.65L12 15.75 7.83 18l.87-4.65L5.25 10.1l4.7-.6z"/>`,
  excellent: `<path d="M7 12.4l3.1 3.1L17.2 8.4" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  good: `<path d="M7.8 12.6l2.7 2.7 5.9-6" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
  book: `<path d="M6 7.4c2.1-.7 4.2-.5 6 .9 1.8-1.4 3.9-1.6 6-.9v9.3c-2.1-.7-4.2-.5-6 .9-1.8-1.4-3.9-1.6-6-.9z" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 8.3v9.3" stroke="#fff" stroke-width="1.4"/>`,
  inaccuracy: `<text x="12" y="16.3" text-anchor="middle" font-size="11" font-weight="800" letter-spacing="-.5">?!</text>`,
  mistake: `<text x="12" y="16.6" text-anchor="middle" font-size="13" font-weight="800">?</text>`,
  miss: `<path d="M8.3 8.3l7.4 7.4M15.7 8.3l-7.4 7.4" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`,
  blunder: `<text x="12" y="16.3" text-anchor="middle" font-size="11.5" font-weight="800" letter-spacing="-1">??</text>`,
  forced: `<path d="M6.5 12h9M12.5 8l4 4-4 4" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export function iconSvg(cls) {
  return `<svg class="cls-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="${COLORS[cls]}" stroke="rgba(0,0,0,.25)" stroke-width="1"/><g fill="#fff" font-family="system-ui,Segoe UI,sans-serif">${GLYPH[cls]}</g></svg>`;
}
