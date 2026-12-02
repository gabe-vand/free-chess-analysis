# Game rating: calibration report

Generated 2026-12-02 by `tools/elo/fit.mjs` from 12768 player-games: rated chess.com games, sampled evenly across rating bands and time controls, analysed by this extension at depth 16. 20% of games were held out; every number below is measured on them.

## How the game rating works

One game, judged on its own, says little about a player's rating. So, like chess.com's (whose game ratings sit close to the players' real ratings), the game rating starts from the player's rating and adjusts it by how much better or worse they played than a typical player of that rating:

> game rating = rating + w × (this game's score − typical score at that rating) ÷ (how fast the typical score rises with rating)

The score comes from a ridge regression on the game's features (accuracy, centipawn loss, rates of each move class, book moves, game length). The scale w is chosen so the two players' game ratings best explain the actual result under the Elo formula (a 400-point gap = 10:1 odds). If a pasted game has no ratings, the plain regression estimate is shown instead.

| Time control | Test games | w | Results explained (log-loss): ratings alone | game ratings | Winner predicted: ratings alone | game ratings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bullet | 435 | 0.22 | 0.6798 | 0.5670 (16.6% better) | 56.8% | 70.6% |
| blitz | 426 | 0.45 | 0.6738 | 0.4854 (28.0% better) | 58.7% | 78.6% |
| rapid | 412 | 0.49 | 0.6475 | 0.4643 (28.3% better) | 63.6% | 80.5% |

Per rating band, the game rating stays centred on the real rating (mean adjustment near 0); the SD shows how far a single game typically moves it.

### bullet

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 139 | +42 | 301 | 903 | +903 |
| 800-1199 | 146 | +71 | 339 | 585 | +580 |
| 1200-1599 | 159 | +16 | 307 | 250 | +191 |
| 1600-1999 | 148 | -30 | 350 | 247 | -185 |
| 2000-2399 | 150 | +15 | 375 | 495 | -494 |
| 2400+ | 130 | +54 | 329 | 834 | -834 |

### blitz

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 159 | +37 | 551 | 724 | +722 |
| 800-1199 | 142 | +64 | 477 | 493 | +477 |
| 1200-1599 | 129 | -38 | 486 | 263 | +100 |
| 1600-1999 | 165 | +12 | 508 | 318 | -140 |
| 2000-2399 | 134 | -89 | 480 | 525 | -484 |
| 2400+ | 128 | -21 | 355 | 719 | -712 |

### rapid

| Rating band | Test player-games | Game rating − rating: mean | SD | Moves-only fallback: MAE | bias |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 156 | +35 | 420 | 609 | +599 |
| 800-1199 | 149 | +46 | 456 | 393 | +316 |
| 1200-1599 | 134 | -11 | 379 | 236 | +35 |
| 1600-1999 | 154 | -35 | 411 | 353 | -237 |
| 2000-2399 | 151 | -50 | 280 | 484 | -474 |
| 2400+ | 81 | -73 | 316 | 657 | -645 |

## Moves-only fallback (no rating available)

| Time control | MAE | Within ±400 | Old hand-made formula: MAE | Within ±400 |
| --- | ---: | ---: | ---: | ---: |
| bullet | 539 | 40% | 672 | 36% |
| blitz | 506 | 43% | 552 | 44% |
| rapid | 443 | 48% | 524 | 47% |

From the moves alone the estimate is pulled towards the middle (beginners come out too high, masters too low); that is why the rating-anchored version is used whenever the rating is known.

Notes: the ratings in the data are chess.com's ratings after each game (a ±~8 point leak of the result). The opening book used for the features is the extension's current one, re-applied to every game.
