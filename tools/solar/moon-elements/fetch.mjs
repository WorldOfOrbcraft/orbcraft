#!/usr/bin/env node
// Download the JPL SSD satellite pages listed in sources.json and check their
// SHA-256 against the pinned values.
//
// Usage (repository root):
//   rtk proxy node tools/solar/moon-elements/fetch.mjs [--out DIR] [--force]
//
// Files go to DIR (default .local/solar-source/moon-elements/raw) together with
// SHA256SUMS and fetch-log.json. Raw responses never go into the public pack.
// A pinned hash that differs exits 1. Unpinned hashes are printed for pinning.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const UA = 'orbcraft-solar-moon-elements/1';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const out = resolve(ROOT, option('--out', '.local/solar-source/moon-elements/raw'));
const sources = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8'));
mkdirSync(out, { recursive: true });

const sums = [];
const log = { fetchedAt: new Date().toISOString(), pages: [] };
let failed = false;

for (const page of sources.pages) {
  const target = join(out, page.file);
  let bytes;
  if (existsSync(target) && !flag('--force')) {
    bytes = readFileSync(target);
  } else {
    const response = await fetch(page.url, { headers: { 'user-agent': UA } });
    if (!response.ok) {
      console.error(`${page.key}: HTTP ${response.status} for ${page.url}`);
      failed = true;
      continue;
    }
    bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(target, bytes);
    log.pages.push({
      key: page.key,
      url: page.url,
      status: response.status,
      lastModified: response.headers.get('last-modified'),
      date: response.headers.get('date'),
      bytes: bytes.length,
    });
  }
  const sha = createHash('sha256').update(bytes).digest('hex');
  sums.push(`${sha}  ${page.file}`);
  if (page.sha256 && page.sha256 !== sha) {
    console.error(`${page.key}: sha256 ${sha} differs from pinned ${page.sha256}`);
    failed = true;
  } else if (!page.sha256) {
    console.log(`${page.key}: unpinned sha256 ${sha} (${bytes.length} bytes)`);
  } else {
    console.log(`${page.key}: ok ${sha} (${bytes.length} bytes)`);
  }
}

writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);
if (log.pages.length) writeFileSync(join(out, 'fetch-log.json'), `${JSON.stringify(log, null, 2)}\n`);
process.exit(failed ? 1 : 0);
