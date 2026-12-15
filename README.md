# Free Chess Review (Stockfish)

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/lgfhbdndeodkkllcghljilljicjiimdm?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/free-chess-review-unlimit/lgfhbdndeodkkllcghljilljicjiimdm)
[![Users](https://img.shields.io/chrome-web-store/users/lgfhbdndeodkkllcghljilljicjiimdm?label=users)](https://chromewebstore.google.com/detail/free-chess-review-unlimit/lgfhbdndeodkkllcghljilljicjiimdm)

[![Free Chess Review: unlimited game reviews, free forever](store/promo/marquee-1400x560.png)](https://chromewebstore.google.com/detail/free-chess-review-unlimit/lgfhbdndeodkkllcghljilljicjiimdm)

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/free-chess-review-unlimit/lgfhbdndeodkkllcghljilljicjiimdm)**

A Chrome and Firefox extension for free, unlimited reviews of finished standard games on
chess.com and Lichess. Stockfish 19 runs on your device and the analysis stays in your browser.
See the [privacy policy](PRIVACY.md).

## Install (for development)

There's no build step: `src` is the extension as the browser runs it.

1. Open `chrome://extensions` and turn on **Developer mode**
2. Click **Load unpacked** and choose the `src` folder

After editing code, reload the extension and refresh any open game tabs.

## Use

- Open a finished game on chess.com or Lichess and click **Free Review** under the moves. The
  button only appears once the game is over (see Fair play).
- The review opens over the page by default; close it with × or Esc. **⚙ Settings → Open
  reviews** switches to a new tab.
- When a game you played or watched ends, the review starts in the background, so it's usually
  ready by the time you click. A **Game over → Free Review** prompt can also appear. Both can be
  turned off in ⚙ Settings.
- The toolbar icon opens the settings popup. From there you can also paste a PGN or game link, or
  look up a player's recent games.

A quick shallow pass makes the review usable within seconds, then it's refined to the chosen
depth (typically 10–30 s in total). Results are cached.

### Keyboard

| Key | Action |
| --- | --- |
| ← / → | previous / next move |
| Home / End (↑ / ↓) | start / end |
| N / P | next / previous key moment |
| F | flip board |
| B | show the best move instead of the one played |
| Esc | leave an explored line |

Drag pieces to explore your own lines; a second engine analyses them live. Right-click and drag to
draw arrows (Shift, Ctrl or Alt for green, red or blue).

## Features

- Move classifications, accuracy, game rating and phase ratings (opening / middlegame / endgame)
- Eval bar, clickable eval graph, engine lines and best-move arrows
- A coach that explains each move in plain words: the tactic it plays or misses, what it allows,
  and what the best move would have done
- Show best move / best line, key moments, and **Learn from mistakes** to retry your errors
- 10 boards and 9 piece sets to choose from (wood and Merida by default), or your own Lichess theme on Lichess games
- Engine depth: 12 (fast), 16 (standard) or 20 (deep)

## How it works

**Classification.** Each move is scored by how much win probability (expected points, a draw
counting as half) it gives away compared with the engine's best move:

| Class | Expected points lost |
| --- | --- |
| Best | the engine's top move |
| Excellent | 0.00 – 0.02 |
| Good | 0.02 – 0.05 |
| Inaccuracy | 0.05 – 0.10 |
| Mistake | 0.10 – 0.20 |
| Blunder | > 0.20 |

Plus **Book** (in the opening book), **Forced** (the only legal move), **Brilliant** (a sound
sacrifice), **Great** (the only good move, and it matters) and **Miss** (failing to punish the
opponent's mistake). The opening book combines named lines with positions common in games between
2000+ rated players (Lichess game database, CC0).

**Accuracy** follows the shape of the Lichess method: per-move accuracy from the win chance each
move gives away, averaged per player.

**Game rating** estimates the level each player performed at in this game, from the move quality of
both players relative to what's typical for their ratings. Lichess ratings are converted to and
from the model's scale using the [ChessGoals rating comparison](https://chessgoals.com/rating-comparison/).
Games without ratings (e.g. a pasted PGN) get an estimate from the moves alone.

**Coach.** `src/core/coach.js` reads the position and the engine's lines and names what it finds:
tactics (forks, pins, skewers, discovered attacks, mate threats…), material (hanging pieces,
trades, sacrifices) and plans (development, king safety, open files, passed pawns…). Its
explanations are in English in every language.

## Fair play

The extension never analyses a game that's still being played:

- While a game is on, it makes no requests about it and changes nothing on the page.
- Once the page shows a result, it confirms with the site's own game data that the game has
  finished before showing **Free Review**. The review page checks again before loading any moves.
- It never reads moves from the page. Games come only from the sites' game data and public APIs
  (finished games only) or a PGN you paste in.
- The optional low-time warning (off by default) is the one thing that runs during a game. It
  reads only your own clock and makes no requests.

## Translations

UI strings live in `src/_locales/<lang>/messages.json` (en, es, pt_BR, de, fr, ru, hi), with
English as the fallback. To add a language, copy the English file, translate each `message`, and
run `node tools/check-locales.mjs`. Store listing translations are in `store/listing/`.

## Releasing

- `npm run package` builds the Chrome zip and `npm run package:firefox` the Firefox zip, both in
  `dist/`.
- The **Extension stores** GitHub Actions workflow builds both packages from the same commit and
  can submit them for review. Store copy is in [store/STORE_LISTING.md](store/STORE_LISTING.md).
- To reproduce the Firefox package from the reviewer source, run `npm run package:firefox` with
  Node.js 22. Third-party build inputs are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Project layout

```
src/                 the extension (load this folder)
  background.js      opens the review tab
  content/           Free Review button on chess.com and Lichess, Lichess theme detection
  analysis/          review page UI
  core/              engine wrapper, classifier, coach, accuracy, game rating, game loaders
  engine/            Stockfish 19 lite (WASM)
  data/              opening names and book positions
  _locales/          UI strings per language
  lib/chess.js       chess.js
store/               store listings, icon source, screenshots
tools/               packaging, store publishing, data builders and tests
```

## Credits and licences

Licensed under GPLv3 (`LICENSE`); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- Stockfish.js by Nathan Rugg (GPLv3)
- chess.js (BSD-2-Clause)
- Piece sets and board images from Lichess (GPL, AGPL, MIT, Apache 2.0, CC BY; see the notices); cburnett knight in the icon (CC BY-SA 3.0)
- lichess-org/chess-openings and the Lichess game database (CC0)

Not affiliated with chess.com or Lichess.
