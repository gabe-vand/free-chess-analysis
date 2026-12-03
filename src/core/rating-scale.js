// Converting ratings between Lichess and chess.com.
//
// The game-rating model (rating.js) was fitted on chess.com games, so it expects chess.com
// ratings: "what's typical for a 1700" means a chess.com 1700. Lichess ratings run higher at most
// levels, so a Lichess game's ratings are put on chess.com's scale first, the game rating is
// worked out there, and the answer is put back on the Lichess scale.
//
// Data: ChessGoals rating comparison, updated July 2026 (https://chessgoals.com/rating-comparison/),
// from established ratings (RD < 150) of ~20,000 active players who play on both sites. Every
// table is keyed by chess.com blitz. Between rows: straight lines; beyond the ends: the end
// segment's slope, continued.

const CC_BLITZ = [
  500, 600, 700, 800, 900, 1000, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500, 1550, 1600,
  1650, 1700, 1750, 1800, 1850, 1900, 1950, 2000, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800,
  2900, 3000,
];
// chess.com bullet and rapid for the chess.com blitz ratings above.
const CHESSCOM = {
  bullet: [
    550, 615, 685, 760, 840, 920, 1010, 1055, 1100, 1145, 1195, 1240, 1290, 1340, 1385, 1435, 1485,
    1540, 1590, 1640, 1690, 1745, 1795, 1850, 1900, 2005, 2110, 2215, 2320, 2425, 2530, 2630, 2725,
    2825, 2915,
  ],
  rapid: [
    815, 905, 995, 1085, 1170, 1255, 1340, 1380, 1420, 1460, 1500, 1540, 1580, 1620, 1655, 1690, 1730,
    1765, 1800, 1835, 1870, 1900, 1935, 1965, 1995, 2055, 2110, 2165, 2215, 2260, 2300, 2340, 2375,
    2405, 2430,
  ],
};
// Lichess ratings for the chess.com blitz ratings above. The 2100-3000 rows of the source table
// are in 100-point steps; the rows 1150…1950 in 50-point steps, as for chess.com.
const LICHESS = {
  blitz: [
    1090, 1160, 1225, 1290, 1360, 1425, 1490, 1525, 1555, 1590, 1620, 1655, 1685, 1720, 1755, 1785,
    1820, 1850, 1885, 1915, 1950, 1980, 2015, 2045, 2080, 2145, 2210, 2275, 2340, 2410, 2475, 2540,
    2610, 2675, 2745,
  ],
  bullet: [
    1060, 1120, 1180, 1240, 1305, 1375, 1445, 1480, 1515, 1550, 1585, 1625, 1660, 1700, 1735, 1775,
    1815, 1855, 1890, 1930, 1970, 2010, 2050, 2095, 2135, 2215, 2300, 2380, 2465, 2550, 2635, 2715,
    2800, 2885, 2970,
  ],
  rapid: [
    1290, 1360, 1425, 1490, 1555, 1615, 1680, 1710, 1740, 1765, 1795, 1825, 1850, 1880, 1905, 1935,
    1960, 1990, 2015, 2040, 2065, 2090, 2115, 2140, 2165, 2215, 2260, 2310, 2355, 2400, 2445, 2490,
    2530, 2575, 2615,
  ],
  classical: [
    1505, 1540, 1575, 1610, 1650, 1690, 1730, 1750, 1770, 1795, 1815, 1835, 1860, 1880, 1900, 1925,
    1945, 1970, 1990, 2015, 2035, 2055, 2080, 2100, 2120, 2165, 2205, 2245, 2280, 2320, 2350, 2385,
    2415, 2440, 2465,
  ],
};

/** Piecewise-linear y(x) through the points (xs[i], ys[i]); xs increasing. */
function interp(xs, ys, x) {
  const n = xs.length;
  let i = 1;
  while (i < n - 1 && x > xs[i]) i++;
  const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]];
  return y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
}

/**
 * Lichess's speed for a chess.com-style TimeControl ("300+3", "180", "1/86400"). Lichess uses its
 * own boundaries (estimated time = base + 40 × increment): under 3 min bullet, under 8 min blitz,
 * under 25 min rapid, else classical. Correspondence has no table of its own: classical is closest.
 */
export function lichessSpeed(timeControl) {
  if (!timeControl || timeControl.includes("/")) return "classical";
  const m = /^(\d+)(?:\+(\d+))?$/.exec(timeControl);
  if (!m) return "blitz";
  const est = +m[1] + 40 * +(m[2] || 0);
  return est < 180 ? "bullet" : est < 480 ? "blitz" : est < 1500 ? "rapid" : "classical";
}

/** A Lichess rating (in Lichess `speed`) as the chess.com rating in chess.com time class `ccClass`. */
export function lichessToChesscom(rating, speed, ccClass) {
  const blitz = interp(LICHESS[speed] || LICHESS.blitz, CC_BLITZ, rating);
  return CHESSCOM[ccClass] ? interp(CC_BLITZ, CHESSCOM[ccClass], blitz) : blitz;
}

/** The reverse: a chess.com rating (in `ccClass`) as a Lichess rating in `speed`. */
export function chesscomToLichess(rating, ccClass, speed) {
  const blitz = CHESSCOM[ccClass] ? interp(CHESSCOM[ccClass], CC_BLITZ, rating) : rating;
  return interp(CC_BLITZ, LICHESS[speed] || LICHESS.blitz, blitz);
}
