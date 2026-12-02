// Opening book.
//
// Two sources:
//  - named openings (data/openings.json, from lichess-org/chess-openings, CC0): every position on
//    a named line, plus the names themselves;
//  - positions strong players reach often (data/book.txt, built by tools/book from the Lichess
//    game database, CC0): stored as 48-bit hashes, 12 hex characters each, no separators.
// A move is "book" while every move so far has led to a position from either source.

/** Position key: the first four FEN fields (pieces, side to move, castling, en passant). */
export function bookKey(fen) {
  return fen.split(" ").slice(0, 4).join(" ");
}

/** 48-bit hash of a position key, as 12 hex characters (two FNV-1a passes). */
export function bookHash(key) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ key.charCodeAt(key.length - 1 - i), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + (b >>> 16).toString(16).padStart(4, "0");
}

/**
 * @param openings  { [key]: 0 | [eco, name] } named-opening positions
 * @param bookText  contents of data/book.txt (optional)
 */
export function makeBook(openings, bookText = "") {
  const hashes = new Set();
  for (let i = 0; i + 12 <= bookText.length; i += 12) hashes.add(bookText.slice(i, i + 12));
  return {
    size: hashes.size,
    has: (fen) => {
      const key = bookKey(fen);
      return key in openings || hashes.has(bookHash(key));
    },
    name: (fen) => openings[bookKey(fen)] || null,
  };
}
