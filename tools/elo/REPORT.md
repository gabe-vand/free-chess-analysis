# Game rating: calibration report

Generated 2026-12-02 by `tools/elo/fit.mjs` from 19817 player-games: rated chess.com games, sampled evenly across rating bands and time controls, analysed by this extension at depth 16. 20% of games were held out; every number below is measured on them.

## How the game rating works

One game, judged on its own, says little about a player's rating. So, like chess.com's (whose game ratings sit close to the players' real ratings), the game rating starts from the player's rating and adjusts it by how much better or worse they played than a typical player of that rating:

> game rating = rating + w × (this game's score − typical score at that rating) ÷ (how fast the typical score rises with rating)

The score comes from a ridge regression on the game's features (accuracy, centipawn loss, rates of each move class, book moves, game length). The scale w is chosen so the two players' game ratings best explain the actual result under the Elo formula (a 400-point gap = 10:1 odds). If a pasted game has no ratings, the plain regression estimate is shown instead.

| Time control | Test games | w | Results explained (log-loss): ratings alone | game ratings | Winner predicted: ratings alone | game ratings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bullet | 679 | 0.18 | 0.6800 | 0.5817 (14.5% better) | 56.8% | 70.3% |
| blitz | 669 | 0.43 | 0.6666 | 0.4864 (27.0% better) | 59.4% | 78.6% |
| rapid | 669 | 0.47 | 0.6434 | 0.4587 (28.7% better) | 64.4% | 81.5% |

Per rating band, the game rating stays centred on the real rating (mean adjustment near 0); the SD shows how far a single game typically moves it.

### bullet

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 214 | +21 | 238 | 910 | +910 |
| 800-1199 | 245 | +46 | 258 | 569 | +563 |
| 1200-1599 | 243 | +2 | 293 | 262 | +191 |
| 1600-1999 | 221 | +2 | 294 | 222 | -152 |
| 2000-2399 | 225 | -2 | 386 | 518 | -515 |
| 2400+ | 212 | +3 | 406 | 868 | -868 |

### blitz

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 245 | +82 | 539 | 745 | +743 |
| 800-1199 | 216 | +62 | 490 | 489 | +475 |
| 1200-1599 | 208 | +23 | 513 | 291 | +125 |
| 1600-1999 | 258 | +19 | 486 | 312 | -142 |
| 2000-2399 | 204 | -77 | 477 | 522 | -486 |
| 2400+ | 212 | +41 | 357 | 679 | -666 |

### rapid

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 230 | +70 | 501 | 668 | +659 |
| 800-1199 | 225 | +24 | 446 | 404 | +346 |
| 1200-1599 | 210 | -14 | 374 | 243 | +81 |
| 1600-1999 | 231 | -19 | 356 | 305 | -182 |
| 2000-2399 | 229 | -23 | 298 | 439 | -402 |
| 2400+ | 215 | -7 | 307 | 579 | -546 |

## Moves-only fallback (no rating available)

| Time control | MAE | Within ±400 | Old hand-made formula: MAE | Within ±400 |
| --- | ---: | ---: | ---: | ---: |
| bullet | 550 | 39% | 667 | 37% |
| blitz | 506 | 44% | 569 | 42% |
| rapid | 441 | 50% | 522 | 48% |

From the moves alone the estimate is pulled towards the middle (beginners come out too high, masters too low); that is why the rating-anchored version is used whenever the rating is known.

Notes: the ratings in the data are chess.com's ratings after each game (a ±~8 point leak of the result). The opening book used for the features is the extension's current one, re-applied to every game.
