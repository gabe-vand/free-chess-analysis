// Builds the Chrome Web Store upload: dist/free-chess-review-<version>.zip
// Usage: node tools/package.mjs   (or: npm run package)
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const dist = path.join(root, "dist");
const manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));

// Sanity checks: every file the manifest/pages reference must exist.
const required = [
  "background.js", "content/content.js", "content/content.css", "content/lichess.js", "content/clock.js", "core/lichess.js",
  "analysis/analysis.html", "analysis/app.js", "analysis/sounds.js", "analysis/looks.js", "img/board/wood4.jpg", "img/pieces/merida/wK.svg",
  "engine/stockfish-19-lite-single.js",
  "engine/stockfish-19-lite-single.wasm", "engine/COPYING-stockfish.txt", "data/openings.json",
  "data/sample-opera-game.pgn", "welcome/welcome.html", "welcome/welcome.css", "welcome/welcome.js",
  "i18n.js", "_locales/en/messages.json",
  ...Object.values(manifest.icons),
];
const missing = required.filter((f) => !fs.existsSync(path.join(src, f)));
if (missing.length) {
  console.error("Missing files:", missing.join(", "));
  process.exit(1);
}
// The description is "__MSG_extDescription__": check it in every language (store max 132).
const localesDir = path.join(src, "_locales");
const locales = fs.existsSync(localesDir) ? fs.readdirSync(localesDir) : [];
const msgKey = (v) => (/^__MSG_(\w+)__$/.exec(v || "") || [])[1];
for (const loc of msgKey(manifest.description) ? locales : [null]) {
  let desc = manifest.description;
  if (loc) {
    const file = path.join(localesDir, loc, "messages.json");
    const entry = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"))[msgKey(desc)];
    if (!entry) {
      console.error(`${loc}: no "${msgKey(desc)}" message for the manifest description`);
      process.exit(1);
    }
    desc = entry.message;
  }
  if ([...desc].length > 132) {
    console.error(`manifest description${loc ? ` (${loc})` : ""} is ${[...desc].length} chars (store max 132)`);
    process.exit(1);
  }
}
if (msgKey(manifest.description) && !locales.includes(manifest.default_locale)) {
  console.error(`default_locale "${manifest.default_locale}" has no _locales folder`);
  process.exit(1);
}

fs.mkdirSync(dist, { recursive: true });
const out = path.join(dist, `free-chess-review-${manifest.version}.zip`);
fs.rmSync(out, { force: true });
// Top-level names (not ".") so entries are stored as "manifest.json", not "./manifest.json".
const entries = fs.readdirSync(src);
// The GPL's licence text and the third-party notices travel with the extension.
const extras = ["LICENSE", "THIRD_PARTY_NOTICES.md"];
// bsdtar ships with Windows 10+ and writes forward-slash paths (Compress-Archive in
// Windows PowerShell 5 writes backslashes, which the Web Store rejects).
// Use the system copy explicitly: Git Bash puts GNU tar (which can't write zips) on PATH.
if (process.platform === "win32") {
  const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-a", "-c", "-f", out, ...entries, "-C", root, ...extras], { cwd: src, stdio: "inherit" });
}
else {
  execFileSync("zip", ["-r", "-X", out, ...entries], { cwd: src, stdio: "inherit" });
  execFileSync("zip", ["-X", out, ...extras], { cwd: root, stdio: "inherit" });
}

console.log(`Built ${path.relative(root, out)} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} MB), version ${manifest.version}`);
