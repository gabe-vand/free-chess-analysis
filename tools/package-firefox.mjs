// Builds the Firefox (addons.mozilla.org) upload: dist/free-chess-review-firefox-<version>.zip
// Usage: node tools/package-firefox.mjs   (or: npm run package:firefox)
//
// Same files as the Chrome zip, with the manifest adapted for Firefox MV3:
//  - background: an event page listing support.js then background.js (Firefox has no
//    background service workers; background.js only calls importScripts when it exists)
//  - browser_specific_settings.gecko: add-on id and Firefox 140+ built-in data consent for
//    requests to the chess sites. Analysis, settings and review history stay on the device.
//  - private windows are excluded because the extension persists review data.
//  - minimum_chrome_version dropped. The CSP (with 'wasm-unsafe-eval') stays as it is.
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const dist = path.join(root, "dist");
const stage = path.join(dist, "firefox-build");
const manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));

const ff = { ...manifest };
delete ff.minimum_chrome_version;
delete ff.cross_origin_embedder_policy; // Chrome-only key (lets Stockfish's worker run inside Lichess's isolated pages)
ff.background = { scripts: ["support.js", "background.js"] };
ff.incognito = "not_allowed";
ff.browser_specific_settings = {
  gecko: {
    id: "free-chess-review@gabe-vand",
    strict_min_version: "140.0",
    data_collection_permissions: { required: ["browsingActivity", "websiteContent", "authenticationInfo"] },
  },
};
if (!ff.content_security_policy || !/wasm-unsafe-eval/.test(ff.content_security_policy.extension_pages || "")) {
  console.error("manifest CSP must keep 'wasm-unsafe-eval' for the Stockfish WebAssembly");
  process.exit(1);
}
for (const f of ff.background.scripts) {
  if (!fs.existsSync(path.join(src, f))) {
    console.error("Missing background script:", f);
    process.exit(1);
  }
}

// Stage a copy of src with the Firefox manifest.
fs.rmSync(stage, { recursive: true, force: true });
fs.cpSync(src, stage, { recursive: true });
fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(ff, null, 2) + "\n");

const out = path.join(dist, `free-chess-review-firefox-${manifest.version}.zip`);
fs.rmSync(out, { force: true });
const entries = fs.readdirSync(stage);
const extras = ["LICENSE", "THIRD_PARTY_NOTICES.md"];
// See package.mjs: Windows' own bsdtar writes zips with forward-slash paths.
if (process.platform === "win32") {
  const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-a", "-c", "-f", out, ...entries, "-C", root, ...extras], { cwd: stage, stdio: "inherit" });
}
else {
  execFileSync("zip", ["-r", "-X", out, ...entries], { cwd: stage, stdio: "inherit" });
  execFileSync("zip", ["-X", out, ...extras], { cwd: root, stdio: "inherit" });
}
fs.rmSync(stage, { recursive: true, force: true });

console.log(`Built ${path.relative(root, out)} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} MB), version ${manifest.version}`);
