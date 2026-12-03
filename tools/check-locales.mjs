// Checks src/_locales: every language has exactly the English keys, the same placeholders, only
// placeholders it defines, the store's length limits, and every key the code uses exists.
// Usage: node tools/check-locales.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const dir = path.join(src, "_locales");
const manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));
const errors = [];
const fail = (msg) => errors.push(msg);

const load = (loc) => JSON.parse(fs.readFileSync(path.join(dir, loc, "messages.json"), "utf8"));
const locales = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "messages.json")));
if (!locales.includes(manifest.default_locale)) fail(`default_locale "${manifest.default_locale}" has no messages.json`);
const en = load("en");
const enKeys = Object.keys(en).sort();
const phNames = (e) => Object.keys(e.placeholders || {}).map((n) => n.toLowerCase()).sort().join(",");

for (const loc of locales) {
  let m;
  try {
    m = load(loc);
  } catch (e) {
    fail(`${loc}: invalid JSON (${e.message})`);
    continue;
  }
  const keys = Object.keys(m);
  for (const k of enKeys) if (!(k in m)) fail(`${loc}: missing key ${k}`);
  for (const k of keys) if (!(k in en)) fail(`${loc}: extra key ${k}`);
  for (const k of keys) {
    if (!/^[A-Za-z0-9_@]+$/.test(k)) fail(`${loc}.${k}: invalid key name`);
    const e = m[k];
    if (!e || typeof e.message !== "string" || !e.message.trim()) {
      fail(`${loc}.${k}: empty message`);
      continue;
    }
    if (en[k] && phNames(e) !== phNames(en[k])) fail(`${loc}.${k}: placeholders [${phNames(e)}] differ from English [${phNames(en[k])}]`);
    const defined = new Set(Object.keys(e.placeholders || {}).map((n) => n.toLowerCase()));
    const used = new Set([...e.message.matchAll(/\$([A-Za-z0-9_@]+)\$/g)].map((x) => x[1].toLowerCase()));
    for (const u of used) if (!defined.has(u)) fail(`${loc}.${k}: uses undefined placeholder $${u.toUpperCase()}$`);
    for (const d of defined) {
      if (!used.has(d)) fail(`${loc}.${k}: placeholder $${d.toUpperCase()}$ not used in the message`);
      const c = e.placeholders[Object.keys(e.placeholders).find((n) => n.toLowerCase() === d)].content;
      if (!/^\$[1-9]$/.test(c || "")) fail(`${loc}.${k}: placeholder ${d} content should be $1..$9, got ${c}`);
      if (en[k] && en[k].placeholders && en[k].placeholders[d] && en[k].placeholders[d].content !== c) {
        fail(`${loc}.${k}: placeholder ${d} is ${c}, English has ${en[k].placeholders[d].content}`);
      }
    }
    // Leftover $1-style references would bypass the placeholders (and break the English fallback).
    if (/\$[1-9]/.test(e.message)) fail(`${loc}.${k}: use named placeholders, not $1..$9, in the message`);
  }
  // Store limits, and names that stay untranslated.
  const name = m.extName && m.extName.message;
  const desc = m.extDescription && m.extDescription.message;
  if (name && [...name].length > 75) fail(`${loc}: extName is ${[...name].length} chars (max 75)`);
  if (desc && [...desc].length > 132) fail(`${loc}: extDescription is ${[...desc].length} chars (max 132)`);
  if (name && !/Stockfish/.test(name)) fail(`${loc}: extName must keep "Stockfish"`);
  if (desc && !(/Stockfish/.test(desc) && /chess\.com/.test(desc))) fail(`${loc}: extDescription must keep "Stockfish" and "chess.com"`);
  if (desc) console.log(`${loc.padEnd(6)} name ${String([...name].length).padStart(2)}  description ${[...desc].length}`);
}

// Every key the code and pages use must exist (in English, and so everywhere).
const used = new Map(); // key -> file
const families = new Map(); // prefix used as t("prefix_" + x) -> file
function scan(file) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file);
  const pats = [
    /__MSG_([A-Za-z0-9_@]+)__/g,
    /data-i18n(?:-[a-z-]+)?="([A-Za-z0-9_]+)"/g,
    /\b(?:t|tr|themeText)\(\s*"([A-Za-z0-9_]+)"\s*[,)]/g,
    /getMessage\(\s*"([A-Za-z0-9_]+)"/g,
    // t(cond ? "keyA" : "keyB")
    /\b(?:t|tr|themeText)\(\s*[^()"]*\?\s*"([A-Za-z0-9_]+)"\s*:\s*"([A-Za-z0-9_]+)"/g,
  ];
  for (const re of pats) for (const m of text.matchAll(re)) for (const k of m.slice(1)) if (k) used.set(k, rel);
  for (const m of text.matchAll(/\b(?:t|tr)\(\s*"([A-Za-z0-9]+_)"\s*\+/g)) families.set(m[1], rel);
}
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) {
      if (!["_locales", "engine", "lib", "data", "img"].includes(f.name)) walk(p);
    } else if (/\.(js|html|json)$/.test(f.name) && p !== path.join(src, "i18n.js")) scan(p); // i18n.js: the mechanism itself
  }
})(src);
for (const [k, file] of used) if (!(k in en) && !k.startsWith("@@")) fail(`${file}: uses unknown key ${k}`);
for (const [prefix, file] of families) {
  if (!enKeys.some((k) => k.startsWith(prefix))) fail(`${file}: no keys start with ${prefix}`);
}
const unused = enKeys.filter((k) => !used.has(k) && ![...families.keys()].some((p) => k.startsWith(p)));
if (unused.length) console.log("Not referenced directly (fine if built dynamically):", unused.join(", "));

if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`\n${errors.length} problem(s).`);
  process.exit(1);
}
console.log(`OK: ${locales.length} locales, ${enKeys.length} keys each.`);
