# Chrome Web Store listing — copy and paste

## Name
Free Chess Review (Stockfish)

## Summary (max 132 characters)
Free full-game reviews for your finished chess.com games, powered by Stockfish 19 running locally in your browser.

## Category
Entertainment (or Education)

## Description

Get a complete review of any finished chess.com game, free and unlimited.

Stockfish 19 runs right inside your browser, so there are no servers, no accounts and no daily limits.

WHAT YOU GET
• Every move classified: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss and Blunder
• Accuracy for both players, calibrated to read like chess.com's
• Game rating: the level each player actually played at in this game
• Opening, middlegame and endgame ratings
• Eval bar, a clickable evaluation graph, engine lines and best-move arrows
• "Show best move" plays the engine's choice in place of yours; best lines play out move by move
• Draw your own arrows and highlights with right-click
• Key moments: jump straight to the turning points of the game
• Learn from your mistakes: replay your misses, mistakes and blunders and find the better move, with hints
• Explore any position: drag pieces to try your own ideas while the engine analyses them live
• Opening names for 3,400+ lines and an opening book of 11,000+ master positions
• A quick review in seconds, refined to full depth in the background
• Your board, your look: the review board uses the same board and piece theme as your chess.com account

HOW TO USE
1. Open any finished game on chess.com
2. Click "Free Review" (with the gold star) under the move list.
   When you finish a game, a "Review this game free" prompt pops up automatically.
3. The review opens right on top of the page (or in a tab, if you prefer). Step through with the arrow keys

The toolbar icon holds your settings, and can open the review in a new tab. You can also paste a PGN, or type a username and pick from that player's recent games.

FAIR PLAY
The review button and the game-over prompt only appear once a game is over. Games in progress are never analysed.

PRIVACY
All analysis happens on your computer, and nothing is collected or uploaded.

Open source (GPLv3). Not affiliated with Chess.com.

## Single purpose (for the "Privacy practices" tab)
Provides free engine-based post-game reviews of finished chess.com games.

## Permission justifications

- **storage:** Saves finished analyses so a reopened game loads instantly, and remembers the
  user's engine depth and board-theme settings. All data stays on the device.
- **scripting:** When the extension is installed or updated, adds the "Free Review" button to
  chess.com tabs that are already open, so they don't need to be reloaded. Only chess.com tabs.
- **contextMenus:** Adds one item, "Support this extension", to the right-click menu of the
  extension's toolbar icon.
- **Host permission https://www.chess.com/\*:** Adds the "Free Review" button to chess.com game
  pages, shows the review over the page, checks that a game has finished, downloads the finished game's moves for analysis, and
  detects the user's board/piece theme.
- **Host permission https://api.chess.com/\*:** Fetches a player's public game archive when the
  user searches by username.
- **Remote code:** None. All code, including the WebAssembly engine, is bundled in the package.
  'wasm-unsafe-eval' in the CSP is required only to run the bundled Stockfish WebAssembly.

## Other links in the extension
- An optional "Support me" button and footer link open the developer's Ko-fi page
  (https://ko-fi.com) in a pop-up window, only when clicked. Nothing is sent to it by the extension.

## Data usage disclosures
- Collects user data: **No** (tick none of the data categories)
- Certify: not sold to third parties; not used for unrelated purposes; not used for
  creditworthiness/lending.

## Privacy policy URL
https://github.com/gabe-vand/free-chess-analysis/blob/main/PRIVACY.md

## Assets
- Store icon: store/store-icon-128.png (128x128: the 96x96 artwork with 16 px transparent padding, as the store guidelines ask; the extension itself uses src/img/icon*.png)
- Screenshots (1280x800, upload in this order):
  1. store/screenshot-1-report.png: the game report
  2. store/screenshot-2-brilliant.png: a brilliant move explained
  3. store/screenshot-3-best-move.png: "Show best move" on an inaccuracy
  4. store/screenshot-4-learn.png: learn from your mistakes
  All show Morphy's Opera Game (1858, public domain); no chess.com page or user appears in them.
- Small promo tile (440x280): optional; not provided.
