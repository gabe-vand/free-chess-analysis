---
name: deploy
description: Release Free Chess Review from gabe-vand/free-chess-analysis to the Chrome Web Store and Mozilla Add-ons. Use for /deploy or requests to submit this extension to both stores. Prompts for major, minor, or patch.
---

# Deploy Free Chess Review

1. Confirm the checkout is on `main` for `gabe-vand/free-chess-analysis`, then fetch `origin`, inspect the working tree, and reconcile with `origin/main` while preserving local changes. Check the GitHub CLI account can dispatch Actions for this repository. If a previous submission failed partway and the user asks to resume that release, watch or rerun that exact failed workflow run instead of incrementing again.
2. Run `node tools/release-version.mjs current` and use `next major`, `next minor`, and `next patch` to display the three resulting versions. Ask the user to choose one with the user-input tool or chat. Wait for their choice before modifying the version or submitting.
3. Check that the `extension-stores` GitHub Actions environment has the `CWS_SERVICE_ACCOUNT_JSON`, `AMO_API_KEY`, and `AMO_API_SECRET` secrets and the `CWS_PUBLISHER_ID` and `CWS_EXTENSION_ID` variables. Use `gh secret list --env extension-stores` and `gh variable list --env extension-stores`. If setup is missing, use the Chrome Web Store developer docs at https://developer.chrome.com/docs/webstore/service-accounts and https://developer.chrome.com/docs/webstore/using-api and Mozilla credentials page at https://addons.mozilla.org/en-US/developers/addon/api/key/. Store values directly in the environment. Do not expose credentials in chat, source control, or output.
4. Run `node tools/release-version.mjs bump <choice>`. Use `/push` to commit the release and push it to GitHub. If the skill tool is unavailable, read and follow `.claude/skills/push/SKILL.md` from the repository root. Verify the pushed commit is on `origin/main` and record its full SHA.
5. Run `gh workflow run extension-stores.yml --repo gabe-vand/free-chess-analysis --ref main -f mode=submit -f version=<new-version> -f commit=<full-sha>`. Use the run URL from the command or locate the run by workflow, commit and title. Watch it to completion and inspect the individual store results. Rerun the same run for a recoverable partial failure. The workflow checks both listings, validates both uploads, includes Firefox reviewer source, and leaves publication after review to the stores.
6. Report the version, GitHub run link, and status of each store. Distinguish a submission awaiting review from a live release.
