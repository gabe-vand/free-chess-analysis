# Release flow: Free Chess Review 1.1.0, from repo to live listing

> **Where things are in this repo:** STORE_LISTING_v3.md is `store/STORE_LISTING.md`. The images from store-upload-v3.zip are in `store/promo/` (screenshot-1 to 5, small-tile-440x280, marquee-1400x560). build-store-assets.py is `tools/store-assets/build.py`.

This flow assumes every item in REPO_SUGGESTIONS.md is built and merged to `main`.

It also uses these files:
- **STORE_LISTING_v3.md:** all text you paste
- **store-upload-v3.zip:** images 1–7, numbered in upload order
- **build-store-assets.py:** your agent should already have put it in the repo at `tools/store-assets/build.py`

Chrome reviews the package and the listing together in a single submission. Firefox is a separate submission and runs in parallel.

---

## Part A. Before you open either store

**1. Make the uninstall survey real.**
Create the form, for example a Google Form with one question, "Why did you uninstall Free Chess Review?", with multiple-choice answers and an "Other" box. Copy its public link. Then open `src/background.js` and confirm `chrome.runtime.setUninstallURL(...)` points to that exact link and not a placeholder. If it doesn't match, have the agent fix it before you go on.

**2. Decide how to handle the Lichess permission warning.** This is your call.
Adding `https://lichess.org/*` as a host permission means Chrome **disables the extension for every existing user** when they update. It stays off until each user clicks to accept the new permission, and some won't.
- **Ship it as is:** this is acceptable while your user count is small.
- **Avoid the warning:** have the agent move Lichess to `optional_host_permissions`. The extension would then ask for Lichess access the first time a user turns on Lichess support, register the Lichess content script with `chrome.scripting.registerContentScripts` after that, and add a "Enable Lichess" toggle in Settings. Do this before step 3 if you choose it.

**3. Get the latest code.**
```
cd free-chess-analysis
git checkout main
git pull
npm install
```

**4. Check that every claim in the listing is true in this build.**
1. Open `chrome://extensions` and remove the development copy of Free Chess Review. Removing it is what makes the next load count as a fresh install.
2. Turn on **Developer mode**, click **Load unpacked**, and choose the `src` folder.

Then check each of these. If any fails, have the agent fix it and repeat from item 1:
- [ ] The welcome page opens by itself on install.
- [ ] **Try a famous game** on the welcome page loads and reviews the Opera Game.
- [ ] The toolbar tooltip and `chrome://extensions` show "Free Chess Review: Unlimited Stockfish Game Review".
- [ ] On chess.com, **Free Review** appears on a finished game and the review completes. The board uses your chess.com theme.
- [ ] On chess.com, during a live game (try a bot game), **no** button appears.
- [ ] On Lichess, **Free Review** appears on a finished game (open any game from lichess.org/@/yourname/all) and the review completes.
- [ ] On Lichess, during a live game (try a game against the computer), **no** button appears.
- [ ] Typing a username on the Load game screen lists recent games. If this only works for chess.com usernames, that is fine: the listing says "type a username" without naming a site.
- [ ] The rating prompt appears at 10, 65, and 250 distinct completed reviews. To test the first prompt in a clean profile, run `await chrome.storage.local.set({ "fgr:reviewsDone": 9 })` in the review page's DevTools console, then open a new game review. Check that **Not now** dismisses the prompt and **Don't ask again** stops future prompts.
- [ ] The Support button is the calmer outline style.
- [ ] Languages: quit Chrome, start it with `--lang=es` (on Windows: `chrome.exe --lang=es`; on macOS: `open -a "Google Chrome" --args --lang=es`), and confirm the extension's text is in Spanish. Repeat with `--lang=hi` to check that Hindi text displays correctly. Then restart Chrome normally.
- [ ] Uninstall survey: in a second Chrome profile, install the unpacked extension, remove it, and confirm your form opens.

**5. Produce the store images.**
- If the agent re-captured `store/screenshot-*.png` with the new Support button, run `python3 tools/store-assets/build.py`. It writes the images to `store/promo/`. That script needs `pip install playwright` and `playwright install chromium` once.
- If it didn't, use `store-upload-v3.zip` from this chat. Those images already show the restyled button.

**6. Build the Chrome package.**
```
npm run package
```
This writes `dist/free-chess-review-1.1.0.zip`. Open the zip and confirm it contains a `_locales` folder with `en, es, pt_BR, de, fr, ru, hi`, and that `manifest.json` shows `"version": "1.1.0"`. The version must be higher than the 1.0.1 that is live now, or the store rejects the upload.

**7. Smoke-test the Chrome zip.**
Unzip it into a new folder. In `chrome://extensions`, turn off the `src` copy, then **Load unpacked** the unzipped folder. Run one chess.com review and one Lichess review. Afterwards, remove this copy and turn the `src` copy back on.

**8. Build the Firefox package and a source archive.**
```
<the Firefox build command the agent added; it's in the README>
git archive --format=zip -o dist/source-1.1.0.zip HEAD
```
Open the Firefox `manifest.json` inside the zip. Confirm it has `browser_specific_settings.gecko.id`, and that it declares that no data is collected: `"data_collection_permissions": { "required": ["none"] }` under `browser_specific_settings.gecko`. Mozilla requires this for new add-ons. If either is missing, have the agent add it.

**9. Update the repo docs.**
Commit `store/promo/*.png` and confirm the following, then commit and push:
- `store/STORE_LISTING.md` contains STORE_LISTING_v3.md.
- `PRIVACY.md` mentions Lichess and the optional uninstall survey.

The privacy policy URL in both stores points to that file on GitHub, so it must be current before you submit.

---

## Part B. Chrome Web Store

**10. Upload the package.**
1. Open chrome.google.com/webstore/devconsole and click **Free Chess Review**.
2. In the left sidebar, click **Package**, then **Upload new package**, and choose `dist/free-chess-review-1.1.0.zip`.
3. Wait until it shows version 1.1.0 as the draft.

The name and summary on the listing now come from the package, so you don't type them anywhere.

**11. Update the English listing.**
1. In the left sidebar, click **Store listing**. The language selector at the top should show **English**.
2. **Description:** select all the existing text, then paste STORE_LISTING_v3.md, Part 2, "Description: English (default)".
3. **Category:** choose Games.
4. **Screenshots:** delete every existing image, then upload `1 screenshot.png` to `5 screenshot.png` in order.
5. **Small promo tile:** upload `6 small promo tile 440x280.png`.
6. **Marquee promo tile:** upload `7 marquee 1400x560.png`.
7. Click **Save draft**.

**12. Fill in the six other languages.**
In the language selector at the top of Store listing, choose each language in turn: Spanish, Portuguese (Brazil), German, French, Russian and Hindi. For each one:
1. Paste that language's description from Part 2.
2. If the console marks screenshots as required for that language, upload the same five screenshots.
3. Click **Save draft**.

If a language is missing from the selector, the package's `_locales` folder doesn't include it. Go back to step 6.

**13. Update Privacy practices.**
In the left sidebar, click **Privacy practices**.
1. Replace the **Single purpose** text with the one in Part 3.
2. Add a justification box for the new `https://lichess.org/*` host permission and update the **scripting** justification, using the Part 3 text.
3. Leave Remote code set to **No**, and leave data usage as is.
4. Click **Save draft**.

**14. Check Distribution.**
In the left sidebar, click **Distribution**. It should still be set to Public, all regions, free. Change nothing.

**15. Submit for review.**
Click **Submit for review**. If the dialog offers to publish automatically after approval, leave that checked. How long review takes is up to Google. Expect a few days, possibly longer, because the update adds a new host permission.

**16. If it's rejected.**
The email names the policy that was broken. Copy the email into a chat with me and I'll tell you exactly what to change. Common causes are a permission justification that doesn't match what the code does, or a description that claims something the reviewer couldn't reproduce.

---

## Part C. Firefox Add-ons (do this alongside Part B)

**17. Create a developer account.**
Go to addons.mozilla.org/developers and sign in with a Mozilla account. Accept the developer agreement.

**18. Submit the add-on.**
1. Click **Submit a New Add-on**, then choose **On this site** so it's listed publicly.
2. Upload the Firefox zip from step 8. Tick **Firefox** for desktop. Leave **Android** unticked unless you've tested it there.
3. **Source code:** when asked whether you used minified or bundled code, answer **Yes**. Stockfish's JavaScript and WebAssembly are compiled. Upload `dist/source-1.1.0.zip`.
4. **Listing details:** fill these in from STORE_LISTING_v3.md, Part 4: name, summary, description, category, support site, license and privacy policy.
5. **Notes to reviewer:** paste the note from Part 4.
6. Submit.
7. Once it's listed, add screenshots 1–5 on the add-on's **Edit Product Page** under **Images**.

Mozilla's review usually takes a few days, but the timing is up to them.

---

## Part D. After both are live

**19. Link both stores.**
Have the agent put both store links in the README and in the welcome page footer. Also make the Firefox build's rating prompt link to the AMO reviews page rather than the Chrome one. If the agent hasn't already done this, it takes one line of code.

**20. Get your first ratings.**
Ask 5–10 people who actually use the extension to leave an honest rating. Don't offer anything in return, because that breaks both stores' policies.

**21. Watch the numbers for two weeks.**
- **Chrome developer console, Analytics:** installs, uninstalls and weekly users.
- **Uninstall form responses:** the most common reason for uninstalling is the next thing to fix.
- **Existing users after the Lichess update:** if weekly users drop sharply right after this update, the permission warning from step 2 is the likely cause.
