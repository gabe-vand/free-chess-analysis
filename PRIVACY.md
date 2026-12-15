# Privacy Policy for Free Chess Review

_Last updated December 14, 2026_

Free Chess Review runs Stockfish in your browser. The developer receives no game data,
analysis results, browsing history, or usage analytics from the extension.

## Requests needed for game reviews

- **Game status and moves.** On supported game pages, the extension sends the game ID to
  chess.com or Lichess to confirm that the game has ended. It requests the finished game's
  moves and player details from the same site when you open a review or when the automatic
  background review starts. On chess.com, the browser may include that site's existing session
  cookies in requests to chess.com. The extension does not read or store the cookie values.
- **Player lookup.** When you search by username, the extension sends the name to the selected
  site's public game API. If chess.com's game endpoint fails, the extension may send names
  read from the chess.com page, including your signed-in username if available, to
  `api.chess.com` to find the finished game in public archives.
- **Themes.** On Lichess, if you choose "My Lichess theme", the extension reads the board and
  pieces you use there and loads that artwork from Lichess's image hosts. It does not read
  themes on chess.com. Move sounds are bundled with the extension. It uses your chess.com or
  Lichess username locally to put your side of the board at the bottom.

Game IDs and lookups go to the relevant chess service. Pasted PGNs and engine results stay
in the browser. The extension has no developer-operated server or analytics.

## Local storage

The extension stores settings, theme and player preferences, cached analyses for up to 40
games, and the game keys and count used to space out store rating reminders. You can change
the background review preference in Settings and opt out of future rating reminders from
the rating banner. Removing the extension clears its local storage.

## Optional external pages

The **Support me** link loads the developer's Ko-fi donation page only if you choose to open
it. Ko-fi handles anything you enter there. The **Rate it** button opens the browser's add-on
store. On uninstall, Chrome opens an optional GitHub feedback page. GitHub receives any
feedback you choose to submit there.

## Limited use and contact

Free Chess Review uses information for the game-review features described above, consistent
with the Chrome Web Store User Data Policy and its Limited Use requirements. The developer
does not sell user data or use it for advertising.

For privacy questions, use the [project issue tracker](https://github.com/gabe-vand/free-chess-analysis/issues).
