# Free Chess Review (Stockfish)

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/caljddjfimfifhnogjkcagkdflkofhgf?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/caljddjfimfifhnogjkcagkdflkofhgf)
[![Users](https://img.shields.io/chrome-web-store/users/caljddjfimfifhnogjkcagkdflkofhgf?label=users)](https://chromewebstore.google.com/detail/caljddjfimfifhnogjkcagkdflkofhgf)

[![Free Chess Review: unlimited game reviews, free forever](store/promo/marquee-1400x560.png)](https://chromewebstore.google.com/detail/caljddjfimfifhnogjkcagkdflkofhgf)

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/caljddjfimfifhnogjkcagkdflkofhgf)**

A Chrome extension that gives any chess.com game a full review for free, using Stockfish 19
running locally in your browser. Nothing is uploaded and there are no limits.

## Install (for development)

There's no build step. The `src` folder is the extension exactly as Chrome runs it, and there's
no `dist` to compile.

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and choose the `src` folder in this project
4. Pin the extension if you like (puzzle-piece icon → pin)

After editing code, click the ↻ reload icon on the extension's card, then refresh any open
chess.com tabs.

## Use

- Open any finished game on chess.com and click **Free Review** in the sidebar, just above the
  move controls. The button only appears once the game is
  over (see Fair play). It's styled with chess.com's own button classes but kept out of
  chess.com's game-over window, so it isn't mistaken for their Game Review.
  If chess.com shows no review button at all, a small floating button appears bottom-right.
- **Lichess** works the same way: on a finished game at `lichess.org/<game id>`, **Free Review**
  appears under the moves (after Rematch / Analysis board when you've just played, or at the
  bottom of the moves panel on a finished game's page), drawn in Lichess's own colours. The
  game-over prompt, background start, open modes and toolbar popup all behave as on chess.com, and
  the review board uses your Lichess board and pieces (2D only; "Classic" otherwise).
- By default the review opens **over the chess.com (or Lichess) page**, in the same tab. Close it with × or
  Esc and you're back on the game. In **⚙ Settings → Open reviews** you can switch to "In a new tab".
- When a game you're playing or watching ends and chess.com doesn't show its own game-over
  window, a **Game over → Free Review** prompt appears. Turn it off with "Don't show after games"
  on the prompt, or the **Prompt me after games** option in ⚙ Settings.
- When a game you played or watched ends, the review **starts in the background straight away**
  (overlay mode), so it's usually ready by the time you click. Only finished games are ever
  analysed; leaving the game page stops it. Turn it off with **Start reviewing as soon as a game
  ends** in ⚙ Settings.
- The **toolbar icon** opens a small settings popup (the same settings as ⚙ on the review page).
  On a finished game it also offers "Open this review in a new tab".
- Or open the review page with no game (popup → "Paste a PGN or find a player's games") and paste a
  chess.com or Lichess link (`lichess.org/<id>`, also with `/white`, `/black` or `#<move>`) or PGN,
  or pick chess.com or Lichess, type a username and pick from their recent games.

Reviews run on several CPU cores at once. A quick shallow pass makes the whole review usable within
a few seconds, then it's refined to the chosen depth (typically 10–30 s in total); a few
classifications can change as the deeper results come in. Results are cached, so reopening a game is
instant.

### Keyboard

| Key | Action |
| --- | --- |
| ← / → | previous / next move |
| Home / End (↑ / ↓) | start / end |
| N / P | next / previous key moment |
| F | flip board |
| B | show the best move instead of the one played (and back) |
| Esc | leave an explored line |
| Mouse wheel on board | step through moves |

Drag or click pieces at any point to explore your own lines; a second engine analyses them live.
Drop the king on its own rook to castle.

**Drawing:** right-click and drag to draw an arrow (knight moves bend into an L), right-click a
square to mark it. Hold Shift, Ctrl or Alt for green, red or blue. Left-click clears them.

## Features

- **Move classifications:** Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake,
  Miss, Blunder, Forced (see below)
- **Accuracy** per player, **game rating** (the level each player played at), and **phase ratings** (opening / middlegame / endgame)
- **Eval bar**, clickable **eval graph**, engine lines, best-move arrows
- **A coach that explains each move** in plain words: the tactic it plays or misses, what it
  allows, and what the best move would have done (see below), with arrows on the board and a
  **Show the threat** button for mistakes
- **Show best move:** plays the engine's choice on the board in place of the move you made, so you
  can compare; **Show best line** plays the whole line move by move
- **Key moments** list plus next/previous key-moment buttons
- **Learn from mistakes / Retry:** replay your misses, mistakes and blunders and try to find the
  better move, with a hint and a reveal-answer option
- **Your chess.com look:** the board, pieces and page background automatically match the theme set on your
  chess.com account (switch with the "Board" menu; use "Classic" for the built-in look)
- Engine depth setting: 12 (fast), 16 (standard), or 20 (deep)

## How the coach explains moves

Every move gets a short explanation, like a human reviewer's. `src/core/coach.js` reads the
position (with a static exchange evaluator for what's really hanging) and the engine's lines, and
names what it finds:

- **Tactics:** forks (including royal forks), pins (to the king or a bigger piece), skewers,
  discovered attacks, discovered and double checks, double attacks, batteries, trapped pieces,
  removing the defender, desperados, in-between moves (zwischenzug), mate threats, and back-rank
  and smothered mates
- **Material:** free pieces and pawns, winning material, winning or giving up the exchange, trades,
  recaptures, sacrifices, hanging pieces, promotion and underpromotion, en passant
- **Plans:** castling, developing, the centre, fianchetto, early queen moves, losing castling
  rights, weakening the king, connecting rooks, open and half-open files, the seventh rank, doubled
  rooks, passed pawns, outposts, king activity in the endgame, doubled pawns, repetition,
  stalemate, getting out of check, defending and saving pieces

For a good move it says what the move does and, when the engine's line has a concrete point, what
it wins ("With accurate play it wins a knight"). For an inaccuracy, mistake, blunder or miss it
says what went wrong, such as the piece it hangs, the fork or pin it allows, or the mate it walks
into. It then says what the best move would have done ("Best was Nd5, which forks the queen and
rook and wins the exchange"). Material is counted along the engine line at quiet points, so a
recapture is never mistaken for a win. When you explore your own line, the coach describes each
move you play, and in **Learn from mistakes** it tells you when an attempt hangs something.

`node tools/test-coach.mjs` runs the motif tests, and
`node tools/test-coach.mjs <dir with node_modules/stockfish> [game.pgn] [depth]` prints the full
commentary for a game.

## How moves are classified

The thresholds follow chess.com's published "expected points" model. Expected points means win
probability, with a draw counting as half a point. chess.com says its expected points depend on
the player's rating as well as the evaluation, and comparing against chess.com's own labels
(`tools/compare-chesscom.mjs`) shows the same: for players rated up to ~1200 the standard (Lichess)
curve matches best, while for strong players chess.com's curve is much steeper. So the classes below
use a curve that stays standard up to 1200 and gets steeper up to 2600 (when the game has ratings).

| Class | Expected points lost |
| --- | --- |
| Best | the engine's top move |
| Excellent | 0.00 – 0.02 |
| Good | 0.02 – 0.05 |
| Inaccuracy | 0.05 – 0.10 |
| Mistake | 0.10 – 0.20 |
| Blunder | > 0.20 |

- **Book:** every move so far led to a position in the opening book: the 3,400+ named lines plus
  ~11,000 positions reached in at least 20 games between 2000+ rated players (Lichess game database,
  CC0; built by `tools/book`, 137 KB).
- **Forced:** the only legal move.
- **Brilliant:** a best or near-best move that sacrifices material (it leaves a piece en prise net
  of what it captured). It only counts if you weren't already completely winning without it and the
  position afterwards isn't bad.
- **Great:** the top move when every alternative is much worse (≥ 0.15 expected points) and the
  choice actually changes the outcome.
- **Miss:** your opponent just made a mistake and your move gave that advantage straight back.

**Accuracy** has the same shape as the Lichess method: each move is scored on a curve of how much
win chance it gave away, then the moves are averaged (a volatility-weighted mean blended with a
harmonic mean). The curve and the blend were refitted to match chess.com's own accuracy numbers.
The fit used 3,900 player-games where chess.com had published them. On held-out games the typical
error is about 4 points; the plain Lichess formula was off by 8-10 points (`tools/elo/exp-acc-nm.mjs`).

**Game rating** answers "what level did each player play at in this game?". In Elo's model, a
player performs at their rating plus some game-to-game form, and the better performance wins. The
game rating estimates that performance from the moves of both players:

- Each player's move quality is compared with what is typical for that matchup (their rating and
  their opponent's).
- Comparing the two players of the same game cancels out how hard the game was.
- The size of the swing is fitted so that the estimates explain real results.
- The swing can never exceed the form that ratings show. A typical game rating lands within about
  ±160-200 of the rating.

It was fitted on 10,500 rated chess.com games analysed by this extension, using each player's exact
rating going into the game. On held-out games, the higher game rating belongs to the winner 81% /
92% / 96% of the time in bullet / blitz / rapid. The higher pre-game rating wins only 55-61% of
the time. There is no bias in any rating band. Method and numbers are in `tools/elo/REPORT.md`.

**Lichess games:** the model was fitted on chess.com ratings, and Lichess ratings are on a
different scale (a Lichess blitz 1755 is about a chess.com blitz 1500). So a Lichess game's ratings
are first converted to chess.com's scale for the game's time control, the game rating is worked out
there, and the result is converted back to Lichess's scale for display. The conversion uses the
ChessGoals rating comparison (July 2026, ~20,000 players active on both sites; `src/core/rating-scale.js`).
Lichess's headers carry ratings from before the game, so the post-game correction chess.com needs
is skipped. `node tools/test-lichess-rating.mjs <dir with node_modules/stockfish> [user]` shows
the result for a player's recent games.

For a game without ratings (e.g. a pasted PGN), an estimate from the moves alone is shown. One game
is weak evidence on its own, so that estimate is pulled towards the middle. During the quick first
pass the game rating is shown dimmed: it typically moves by about 25 once the full-depth pass
finishes.

## Translations

The extension follows the browser's language: English, Spanish (`es`), Portuguese (`pt_BR`),
German (`de`), French (`fr`), Russian (`ru`) and Hindi (`hi`). Every string lives in
`src/_locales/<lang>/messages.json`; English (`en`) is the default and the fallback for any
missing message. The manifest's name, description and toolbar title use `__MSG_…__` keys.

- Pages mark their text with `data-i18n="key"` (also `data-i18n-html`, `-title`, `-placeholder`,
  `-aria-label`); `src/i18n.js` fills it in and exports `t(key, ...subs)` for the review page. The
  HTML keeps the English text, and when the review page is served over plain http (no
  `chrome.i18n`) `i18n.js` loads the English messages instead. Content scripts call
  `chrome.i18n.getMessage` directly, with the English text as fallback.
- **The coach's move explanations stay in English** in every language: they're generated sentence
  by sentence in `src/core/coach.js`. Opening names, PGN headers (e.g. the termination) and error
  messages from chess.com's and Lichess's APIs (`src/core/*.js`) are English too.
- Store listing translations are in `store/listing/<lang>.md`.

To add a language: copy `src/_locales/en/messages.json` to `src/_locales/<code>/messages.json`
(Chrome's locale codes, e.g. `it`, `pl`, `zh_CN`), translate each `message` (keep `$NAME$`
placeholders and the `placeholders` blocks as they are, drop the `description`s, keep "Stockfish",
"chess.com" and "Lichess" as they are) and set `langCode`. Then run `node tools/check-locales.mjs`:
it checks the keys and placeholders match English, the name (75) and description (132) fit the
store, and that every key the code uses exists. Add `store/listing/<code>.md` for the store.

## Fair play

The extension never analyses a game that's still being played:

- While a game is being played, the extension makes no requests about it and changes nothing on
  the page. Once chess.com's page shows the result, it confirms with chess.com's own game data
  (`isFinished: true`), then shows **Free Review** (and the game-over prompt) within about a second.
- The review page runs the same check again before downloading any moves, so links and the
  toolbar popup can't get around it.
- It never reads moves from the page itself. Games only come from chess.com's game data
  (finished games only), its public archive API (finished games only), Lichess's public API
  (finished games only), or a PGN you paste in.
- On Lichess it's the same: nothing happens while a game is on. Once Lichess's page shows the
  result, the extension asks Lichess's game export API for the game's status (without its moves)
  and only shows **Free Review** if the status is a finished one (not `created` / `started`).
  The review page checks the status again before it uses any moves.

## Releasing to the Chrome Web Store

First release:

1. `npm run package` → `dist/free-chess-review-<version>.zip`. The script checks that the
   manifest's files exist and the description fits the store's 132 characters. It also adds
   `LICENSE` and `THIRD_PARTY_NOTICES.md` to the zip.
2. Smoke-test the zip: unzip it somewhere, **Load unpacked** that folder (with the development
   copy disabled), open a finished chess.com game, click **Free Review**, and let the review
   finish.
3. Register at the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole)
   (one-time US$5 fee; account verification can take a little while).
4. **Items → New item** → upload the zip.
5. Fill in each tab from [store/STORE_LISTING.md](store/STORE_LISTING.md):
   - **Store listing:** description, category, language, the store icon
     (`store/store-icon-128.png`), the five framed screenshots and the two promo tiles in
     `store/promo/` (see the table in STORE_LISTING.md). Regenerate them after new raw screenshots
     with `python tools/store-assets/build.py` (needs `pip install playwright` and
     `python -m playwright install chromium`).
   - **Privacy practices:** single purpose, one justification per permission, "No" to remote
     code, no data collected, the three certifications, and the privacy-policy URL.
   - **Distribution:** Public (or Unlisted to try it first), all regions, free.
6. **Submit for review.** Review usually takes a few days. Host permissions can make it a bit
   longer. If it's rejected, the email names the policy and the fix.
7. Once it's live, add the store link to this README.

Updates: bump `"version"` in `src/manifest.json` (and `package.json`), run `npm run package`,
then upload the new zip under **Package** on the item's page and submit. Users update
automatically.

The repo must stay public. It hosts the privacy policy, and a public repo satisfies the GPL's
source-availability requirement.

### Firefox (AMO)

`npm run package:firefox` → `dist/free-chess-review-firefox-<version>.zip`. It packs the same
`src` files with a Firefox manifest: `background.scripts` (`support.js`, `background.js`) instead
of the service worker, `browser_specific_settings.gecko` (id `free-chess-review@gabe-vand`,
Firefox 121+, no data collected) and no `minimum_chrome_version`. Everything the extension uses
(`storage.session`, `scripting`, `contextMenus`, the `'wasm-unsafe-eval'` CSP) exists in Firefox
MV3 from version 121.

1. Try it first: `about:debugging` → **This Firefox** → **Load Temporary Add-on** → pick
   `manifest.json` inside the unzipped folder. Firefox treats MV3 host permissions as optional:
   allow the site access (puzzle-piece menu or `about:addons` → Permissions) before testing.
2. Upload the zip at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/).
   AMO asks for the source code because the engine is minified: link this repository (the
   Stockfish build comes from the `stockfish` npm package, see `package.json`).

## Project layout

```
src/                     ← load this folder as the extension
  manifest.json
  background.js          opens the review tab
  content/               "Free Review" button + theme detection on chess.com and Lichess
                         (content.js; lichess.js holds what differs on Lichess)
  analysis/              review page UI (board, graph, coach, retry mode)
  core/                  engine wrapper, classifier, coach (move explanations), accuracy, game rating (rating.js + the fitted
                         rating-model.js), opening book, chess.com and Lichess loaders
                         (chesscom.js, lichess.js), TCN decoder
  engine/                Stockfish 19 lite (WASM, single-threaded)
  data/openings.json     opening names (built by tools/build-openings.mjs)
  data/book.txt          opening-book positions (built by tools/book)
  data/sample-opera-game.pgn  the "Try a famous game" sample (analysis.html#sample)
  welcome/               page shown once after install (how it works + sample game)
  _locales/              UI strings per language (see Translations); i18n.js applies them
  lib/chess.js           chess.js 1.4
store/                   Web Store listing text (STORE_LISTING.md), icon source, raw screenshots
  promo/                 framed screenshots and promo tiles, built by tools/store-assets/build.py
tools/
  package.mjs            builds the Web Store zip into dist/
  package-firefox.mjs    builds the Firefox (AMO) zip into dist/
  store-assets/build.py  renders store/promo/*.png from the raw screenshots (Playwright)
  build-openings.mjs     rebuilds data/openings.json from tools/openings-src/*.tsv
  book/                  builds data/book.txt from the Lichess game database
  elo/                   data collection and fitting for the game rating and accuracy (see elo/REPORT.md)
  compare-pool.mjs       checks the parallel engine pool against a single engine
  check-locales.mjs      checks src/_locales (same keys and placeholders everywhere, store limits)
  test-coach.mjs         tests the coach's motif detection (and prints a game's commentary)
  test-analyze.mjs       runs the full pipeline in Node:
                         node tools/test-analyze.mjs <dir containing node_modules/stockfish> [game.pgn] [depth]
  test-lichess.mjs       tests the Lichess loader (links, clocks, refusing games in progress),
                         with live calls to Lichess's API: node tools/test-lichess.mjs [username] [--offline]
```

## Credits and licences

This project is licensed under GPLv3 (`LICENSE`); see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for details. Privacy policy: [PRIVACY.md](PRIVACY.md).

- Stockfish.js by Nathan Rugg (GPLv3; see `src/engine/COPYING-stockfish.txt`). If you
  redistribute this extension, the GPL applies.
- chess.js (BSD-2-Clause)
- cburnett piece set (CC BY-SA 3.0), used for the "Classic" board
- lichess-org/chess-openings (CC0)
- Lichess game database (CC0), for the opening-book positions

Not affiliated with chess.com. Board-theme images are loaded from chess.com's own image server
and only for the theme your account already uses.
