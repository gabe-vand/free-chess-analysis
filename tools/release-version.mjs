import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const files = ['src/manifest.json', 'package.json', 'package-lock.json'];
const bumpTypes = ['major', 'minor', 'patch'];

export function versionParts(version) {
  if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version)) {
    throw new Error(`Expected a major.minor.patch version, received ${version}`);
  }
  const parts = version.split('.').map(Number);
  if (parts.some(part => part > 65535) || parts.every(part => part === 0)) {
    throw new Error(`Version ${version} is outside the Chrome manifest version range`);
  }
  return parts;
}

function main([command = 'current', argument]) {
  const documents = files.map(file => {
    const path = new URL(`../${file}`, import.meta.url);
    const source = readFileSync(path, 'utf8');
    return { path, source, data: JSON.parse(source) };
  });
  const [manifest, pkg, lock] = documents.map(({ data }) => data);
  const current = manifest.version;
  const parts = versionParts(current);
  if ([pkg.version, lock.version, lock.packages?.['']?.version].some(version => version !== current)) {
    throw new Error('Manifest, package and lockfile versions must agree');
  }

  if (command === 'current') return current;
  if (command === 'check') {
    if (argument !== current) throw new Error(`Expected version ${argument}, found ${current}`);
    return current;
  }
  const index = bumpTypes.indexOf(argument);
  if (!['next', 'bump'].includes(command) || index === -1) {
    throw new Error('Usage: release-version.mjs current | check <version> | next <major|minor|patch> | bump <major|minor|patch>');
  }
  const next = parts.map((part, i) => i < index ? part : i === index ? part + 1 : 0).join('.');
  versionParts(next);
  if (command === 'next') return next;

  manifest.version = pkg.version = lock.version = lock.packages[''].version = next;
  for (const { path, source, data } of documents) {
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`.replaceAll('\n', newline));
  }
  return next;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
