# Chrome Web Store listing — copy and paste

## Name
Free Game Review (Stockfish)

## Summary (max 132 characters)
Free full-game reviews for your finished chess.com games, powered by Stockfish 19 running locally in your browser.

## Category
Entertainment (or Education)

## Description

Get a complete review of any finished chess.com game, free and unlimited.

Stockfish 19 runs right inside your browser, so there are no servers, no accounts and no daily limits.

WHAT YOU GET
• Every move classified: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss and Blunder
• Accuracy for both players, an estimated game rating, and opening, middlegame and endgame ratings
• Eval bar, a clickable evaluation graph, engine lines and best-move arrows
• "Show best move" plays the engine's choice in place of yours; best lines play out move by move
• Draw your own arrows and highlights with right-click
• Key moments: jump straight to the turning points of the game
• Learn from your mistakes: replay your misses, mistakes and blunders and find the better move, with hints
• Explore any position: drag pieces to try your own ideas while the engine analyses them live
• Opening names for 3,400+ lines
• Your board, your look: the review board uses the same board and piece theme as your chess.com account

HOW TO USE
1. Open any finished game on chess.com
2. Click the green "Free Review" button in the bottom-right corner (or the toolbar icon).
   When you finish a game, a "Review this game free" prompt pops up automatically.
3. The review opens right on top of the page (or in a tab, if you prefer). Step through with the arrow keys

You can also paste a PGN, or type a username and pick from that player's recent games.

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
- **Host permission https://www.chess.com/\*:** Adds the "Free Review" button to chess.com game
  pages, shows the review over the page, checks that a game has finished, downloads the finished game's moves for analysis, and
  detects the user's board/piece theme.
- **Host permission https://api.chess.com/\*:** Fetches a player's public game archive when the
  user searches by username.
- **Remote code:** None. All code, including the WebAssembly engine, is bundled in the package.
  'wasm-unsafe-eval' in the CSP is required only to run the bundled Stockfish WebAssembly.

## Data usage disclosures
- Collects user data: **No** (tick none of the data categories)
- Certify: not sold to third parties; not used for unrelated purposes; not used for
  creditworthiness/lending.

## Privacy policy URL
https://github.com/gabe-vand/free-chess-analysis/blob/main/PRIVACY.md

## Assets
- Icon: src/img/icon128.png
- Screenshots (1280x800): store/screenshot-*.png
