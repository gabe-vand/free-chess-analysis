# Game rating: calibration report

Generated 2026-12-02 by `tools/elo/fit.mjs`: rated chess.com games sampled evenly across rating bands and time controls, analysed by this extension at depth 16. 20% of games (by game id) were held out; every number below is measured on them. Ratings are the ones going into each game (exact where the player's previous game was found, otherwise the reported post-game rating with the game's own change undone).

## What the number means

Elo's model: in any one game a player performs at their rating plus some form, and the better performance wins. The game rating is the best estimate of that performance from the moves of both players. Each player's move quality is measured against what is typical for the matchup, the two players are compared (which cancels out how hard the game was), and the size of the swing is fitted so the estimates explain real results. It can never stray further from the rating than real game-to-game form does.

| Time control | Test games | Form SD (from ratings) | Winner gets the higher number: ratings alone | game ratings | old formula | Results log-loss: ratings | model |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bullet | 715 | 277 | 55.3% | 80.6% | 80.5% | 0.686 | 0.439 |
| blitz | 714 | 277 | 56.6% | 92.4% | 92.1% | 0.676 | 0.253 |
| rapid | 712 | 277 | 61.4% | 95.5% | 95.9% | 0.661 | 0.207 |

Win probabilities from the model are calibrated (predicted → observed share of points for White):

- bullet: 0.04 → 0.06 (n 112), 0.19 → 0.19 (n 179), 0.51 → 0.53 (n 148), 0.80 → 0.75 (n 176), 0.96 → 0.97 (n 100)
- blitz: 0.03 → 0.02 (n 217), 0.18 → 0.16 (n 80), 0.49 → 0.45 (n 82), 0.82 → 0.79 (n 76), 0.97 → 0.97 (n 259)
- rapid: 0.02 → 0.01 (n 227), 0.16 → 0.08 (n 75), 0.51 → 0.58 (n 65), 0.83 → 0.86 (n 82), 0.98 → 0.99 (n 263)

## Game rating vs the player's rating, by rating band

### bullet

| Rating | Players | Game rating − rating: mean | SD | Moves-only estimate: bias | RMSE |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 235 | +2 | 196 | +903 | 951 |
| 800-1199 | 251 | +15 | 173 | +554 | 611 |
| 1200-1599 | 258 | +0 | 159 | +200 | 334 |
| 1600-1999 | 236 | -9 | 154 | -171 | 299 |
| 2000-2399 | 220 | +6 | 141 | -504 | 566 |
| 2400+ | 230 | -2 | 148 | -855 | 898 |

### blitz

| Rating | Players | Game rating − rating: mean | SD | Moves-only estimate: bias | RMSE |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 263 | -27 | 233 | +729 | 816 |
| 800-1199 | 235 | +6 | 199 | +456 | 545 |
| 1200-1599 | 222 | +14 | 211 | +129 | 379 |
| 1600-1999 | 274 | +8 | 195 | -150 | 388 |
| 2000-2399 | 215 | +2 | 200 | -482 | 613 |
| 2400+ | 219 | +16 | 191 | -673 | 763 |

### rapid

| Rating | Players | Game rating − rating: mean | SD | Moves-only estimate: bias | RMSE |
| --- | ---: | ---: | ---: | ---: | ---: |
| <800 | 241 | -12 | 243 | +618 | 727 |
| 800-1199 | 241 | +3 | 213 | +348 | 508 |
| 1200-1599 | 221 | +2 | 186 | +97 | 329 |
| 1600-1999 | 250 | -7 | 196 | -167 | 359 |
| 2000-2399 | 235 | -4 | 178 | -381 | 491 |
| 2400+ | 236 | +7 | 138 | -545 | 640 |

## Without ratings

| Time control | Moves-only RMSE | Old hand-made formula RMSE |
| --- | ---: | ---: |
| bullet | 654 | 806 |
| blitz | 607 | 693 |
| rapid | 529 | 653 |

From the moves alone the estimate is pulled towards the middle; a single game cannot tell a 1300 from a 1700 reliably. That is why the rating-based model is used whenever both ratings are known.
