#!/usr/bin/env node
/**
 * Issue 50: the web export must actually contain the stadium photo and
 * the 12 default team logos. They are require()d from code
 * (src/app/index.tsx, src/team/defaultLogos.ts), so Metro bundles them —
 * but a publish step that drops large/binary files silently shipped a
 * web build without them. Run after `npx expo export -p web` and BEFORE
 * publishing:  node tools/check-web-assets.mjs [distDir]
 * Exits 1 listing anything missing. Matching is by content hash, so
 * hashed asset filenames are fine.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2] ?? 'dist';
const wanted = [
  'assets/images/stadium-blue.jpg',
  ...['lion', 'eagle', 'crown', 'star', 'tiger', 'falcon', 'wolf', 'bull', 'panther', 'stallion', 'cobra', 'phoenix']
    .map((k) => `assets/images/logo-default-${k}.png`),
];
const hash = (buf) => createHash('sha256').update(buf).digest('hex');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

let files;
try {
  files = walk(dist);
} catch {
  console.error(`check-web-assets: no export at ${dist} — run npx expo export -p web first`);
  process.exit(1);
}
const present = new Set(files.map((f) => hash(readFileSync(f))));
const missing = wanted.filter((w) => !present.has(hash(readFileSync(w))));
if (missing.length) {
  console.error(`check-web-assets: MISSING from ${dist}:\n${missing.map((m) => `  ${m}`).join('\n')}`);
  console.error('Do not publish this export — the web build would ship without these images (issue 50).');
  process.exit(1);
}
console.log(`check-web-assets: stadium + 12 default logos all present in ${dist} (${files.length} files)`);
