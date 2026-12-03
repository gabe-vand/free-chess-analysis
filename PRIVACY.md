# Privacy Policy — Free Chess Review (Stockfish)

_Last updated: 3 December 2026_

Free Chess Review does not collect, sell, or share any personal data. It has no analytics, no
tracking, and no servers of its own.

## What the extension accesses

- **chess.com game data.** When you ask for a review, the extension downloads that game's moves
  and player names from chess.com, the same data chess.com shows on the game page. If you search
  by username, it fetches that player's public game archive from chess.com's public API
  (api.chess.com).
- **Lichess game data.** The same for games on lichess.org: when you ask for a review, the
  extension downloads that finished game from Lichess's public API (lichess.org/game/export). If
  you search by username, it fetches that player's recent finished games (lichess.org/api/games/user).
- **Your board theme.** On chess.com pages, the extension notes the names of the board and piece
  theme images the page loads and the page background you selected, so the review page can match your chess.com look.
  On Lichess pages it notes the addresses of the board and piece images your Lichess settings use,
  for the same reason.
- **Your username.** The chess.com or Lichess username you're signed in with, read from the page,
  only to show your side of the board at the bottom of a review. It's kept in local extension
  storage and never sent anywhere.
- **Whether a game is finished.** Before showing the review button or the game-over prompt, the extension checks
  chess.com's game data (on Lichess: the game's status from Lichess's API) to confirm the game is over. Games in progress are never analysed.

## Where your data goes

- All chess analysis runs **locally in your browser** using the bundled Stockfish engine. Games
  are not uploaded anywhere.
- The extension keeps a few things in your browser's local extension storage: cached analyses
  (the 40 most recent games), your chosen engine depth, your detected board theme, and your display preferences (game-over prompt, where reviews open). They never
  leave your computer, and removing the extension deletes them.
- The only network requests go to www.chess.com, api.chess.com, images.chesscomfiles.com,
  lichess.org and lichess1.org (Lichess's image server, for your Lichess board and pieces), which
  are the sources of the data above.
- If you click "Support me" (or the support link), the developer's Ko-fi page (ko-fi.com) opens in
  a pop-up window. The extension sends nothing to it; anything you enter there is between you and
  Ko-fi.
- To decide when to ask once for a store rating, the extension counts finished reviews in local
  extension storage. The count never leaves your computer.
- When you uninstall, Chrome opens a short optional feedback form; nothing is sent unless you fill it in.

## Contact

Questions: open an issue on the project's repository.
