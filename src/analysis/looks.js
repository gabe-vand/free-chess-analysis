// The built-in boards and piece sets, picked in Settings (see THIRD_PARTY_NOTICES.md for each).
// light/dark are the coordinate colours: dark text on light squares, light text on dark ones.

const flat = (light, dark) => {
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="${light}"/>`;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if ((r + f) % 2) svg += `<rect x="${f}" y="${r}" width="1" height="1" fill="${dark}"/>`;
  return "data:image/svg+xml," + encodeURIComponent(svg + "</svg>");
};
const image = (file) => new URL(`../img/board/${file}`, import.meta.url).href;

export const BOARDS = {
  wood4: { image: image("wood4.jpg"), light: "#ecd2a4", dark: "#7a4f2c" },
  maple2: { image: image("maple2.jpg"), light: "#f1dcb8", dark: "#8f5e44" },
  "blue-marble": { image: image("blue-marble.jpg"), light: "#efebe2", dark: "#7a879a" },
  marble: { image: image("marble.jpg"), light: "#c9d6ca", dark: "#4d644e" },
  blue3: { image: image("blue3.jpg"), light: "#dfe7ef", dark: "#3b6593" },
  olive: { image: image("olive.jpg"), light: "#d6d0bf", dark: "#6e6756" },
  tournament: { image: flat("#ecd6b0", "#a97e57"), light: "#ecd6b0", dark: "#a97e57" },
  slate: { image: flat("#e4e8ea", "#7f95a5"), light: "#e4e8ea", dark: "#7f95a5" },
  seaglass: { image: flat("#e2ebe6", "#6e9a90"), light: "#e2ebe6", dark: "#6e9a90" },
  parchment: { image: flat("#eae3d1", "#a8854c"), light: "#eae3d1", dark: "#8a6a35" },
  glacier: { image: flat("#d8e3e8", "#7799b0"), light: "#d8e3e8", dark: "#7799b0" },
};
export const PIECE_SETS = ["merida", "cburnett", "chessnut", "fantasy", "celtic", "spatial", "pirouetti", "mpchess", "papercut"];
export const DEFAULT_BOARD = "wood4";
export const DEFAULT_PIECES = "merida";

/** The board theme (see Board.setTheme) for a board id and piece set, falling back to the defaults. */
export function builtInLook(boardId, pieces) {
  const id = BOARDS[boardId] ? boardId : DEFAULT_BOARD;
  const b = BOARDS[id];
  const set = PIECE_SETS.includes(pieces) ? pieces : DEFAULT_PIECES;
  return {
    id,
    set,
    boardImage: b.image,
    light: b.light,
    dark: b.dark,
    pieceUrl: (color, type) => new URL(`../img/pieces/${set}/${color}${type.toUpperCase()}.svg`, import.meta.url).href,
  };
}
