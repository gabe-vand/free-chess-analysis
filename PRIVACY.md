# Privacy Policy — Free Chess Review (Stockfish)

_Last updated: 2 December 2026_

Free Chess Review does not collect, sell, or share any personal data. It has no analytics, no
tracking, and no servers of its own.

## What the extension accesses

- **chess.com game data.** When you ask for a review, the extension downloads that game's moves
  and player names from chess.com, the same data chess.com shows on the game page. If you search
  by username, it fetches that player's public game archive from chess.com's public API
  (api.chess.com).
- **Your board theme.** On chess.com pages, the extension notes the names of the board and piece
  theme images the page loads and the page background you selected, so the review page can match your chess.com look.
- **Whether a game is finished.** Before showing the review button or the game-over prompt, the extension checks
  chess.com's game data to confirm the game is over. Games in progress are never analysed.

## Where your data goes

- All chess analysis runs **locally in your browser** using the bundled Stockfish engine. Games
  are not uploaded anywhere.
- The extension keeps a few things in your browser's local extension storage: cached analyses
  (the 40 most recent games), your chosen engine depth, your detected board theme, and your display preferences (game-over prompt, where reviews open). They never
  leave your computer, and removing the extension deletes them.
- The only network requests go to www.chess.com, api.chess.com and images.chesscomfiles.com,
  which are the sources of the data above.
- If you click "Support me" (or the support link), the developer's Ko-fi page (ko-fi.com) opens in
  a pop-up window. The extension sends nothing to it; anything you enter there is between you and
  Ko-fi.

## Contact

Questions: open an issue on the project's repository.
