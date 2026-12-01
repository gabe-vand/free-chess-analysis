// Decoder for chess.com's TCN move encoding (two characters per move).
const T = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=";
const PROMO = "qnrbkp";

function sq(i) {
  return "abcdefgh"[i % 8] + (Math.floor(i / 8) + 1);
}

/** Returns an array of {from, to, promotion?} objects. */
export function decodeTCN(str) {
  const out = [];
  for (let i = 0; i + 1 < str.length; i += 2) {
    const from = T.indexOf(str[i]);
    let to = T.indexOf(str[i + 1]);
    const mv = {};
    if (to > 63) {
      mv.promotion = PROMO[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 1) % 3) - 1;
    }
    mv.from = sq(from);
    mv.to = sq(to);
    out.push(mv);
  }
  return out;
}
