// Guards against a concept being implemented again outside its one module (0.23.0, the dedup audit of 2026-12-14).
// Each rule names a pattern that only an implementation writes, the files allowed to contain it, and where to look.
// Run by `bun run check`. Extension point: add a rule to RULES (another line's concepts: wrapLongitude, RAD, ...).
//
//   bun tools/check-duplicates.ts          exits 1 and lists each file that defines a concept outside its module

import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'

export interface DuplicateRule {
  concept: string
  /** Text only an implementation of the concept writes. */
  pattern: RegExp
  /** Repository paths (with `/`) where it may appear: the one implementation, and justified exceptions. */
  allowed: readonly string[]
  /** Folders searched. */
  roots: readonly string[]
}

export const RULES: readonly DuplicateRule[] = [
  {concept: 'mulberry32 (use src/core/random)', pattern: /0x6d2b79f5/i, allowed: ['src/core/random.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  // 0.35.0: FNV-1a's offset basis. site/interact's canvas digest runs inside page.evaluate (no imports there); the
  // collision state digest is a two-lane multiply-xorshift that only starts from the same basis.
  {concept: 'FNV-1a (use src/core/hash fnv1a / fnv1aWords)', pattern: /0x811c9dc5/i, allowed: ['src/core/hash.ts', 'src/site/interact.ts', 'src/simulation/collisions.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  {concept: 'LCG 1664525 (use src/core/random lcg)', pattern: /\b1664525\b/, allowed: ['src/core/random.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  // tools/perf/tooling-0200.ts keeps a site's own decoder, as the site wrote it, to measure the library's against it.
  {concept: 'gzip magic test (use src/data/gzip isGzip / startsAsGzip)', pattern: /0x1f\b[^\n]{0,40}0x8b/i, allowed: ['src/data/gzip.ts', 'tools/perf/tooling-0200.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  {concept: 'gzip inflation (use src/data/gzip inflateBytes / inflateStream)', pattern: /new DecompressionStream\(/,
    // data/stream reads a body as it streams, under an encoded-size limit: the one streaming decoder.
    allowed: ['src/data/gzip.ts', 'src/data/stream.ts', 'tools/perf/tooling-0200.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  {concept: 'compressed size (use src/bundler/size)', pattern: /\b(?:brotliCompressSync|gzipSync)\(/, allowed: ['src/bundler/size.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  {concept: 'precompressed folder names (use src/bundler/layout)', pattern: /\+\s*['"`]-(?:br|identity)\b/, allowed: ['src/bundler/layout.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  {concept: 'median (use src/perf/stats)', pattern: /^(?:export )?(?:function median\b|const median = \((?:values|xs|list): number\[\]\) => \{?\s*(?:const s(?:orted)? = )?\[?\.{0,3}\w*\]?\.sort)/m,
    // phone-perf's `median` is the published alias of this one; tools/perf/production*.ts belong to the production line.
    allowed: ['src/perf/stats.ts', 'runtime/scripts/phone-perf.mts', 'tools/perf/production.ts'], roots: ['src', 'tools', 'runtime/scripts']},
  // 0.24.0: one walk of a folder's files for the build-time tools (precompressAssets, routePreload, listOutput, the budget).
  {concept: 'folder walk (use src/bundler/files listFiles)', pattern: /isDirectory\(\)\)\s*(?:await\s+)?walk\(/, allowed: ['src/bundler/files.ts'], roots: ['src/site', 'src/bundler', 'runtime/scripts']},
  // 0.27.0 lib-ui: one router (`./react/shell`) and one full-screen toggle, in place of the copy every site made.
  {concept: 'popstate router (use src/react/shell/nav navigate, usePath)', pattern: /addEventListener\(\s*['"]popstate['"]/, allowed: ['src/react/shell/nav.ts'], roots: ['src']},
  {concept: 'full-screen toggle (use src/react/mapUi/FullscreenButton)', pattern: /\.requestFullscreen\(/, allowed: ['src/react/mapUi/FullscreenButton.tsx'], roots: ['src']},
  // 0.27.0: the React components join class names with one helper.
  {concept: 'class name join (use src/react/cx cx)', pattern: /\.filter\(Boolean\)\.join\((?:' '|" ")\)/, allowed: ['src/react/cx.ts'], roots: ['src/react']},
  {concept: 'content-type table (use src/site/serve CONTENT_TYPES)', pattern: /['"]\.woff2['"]\s*:\s*['"]font\/woff2['"]/, allowed: ['src/site/serve.ts'], roots: ['src', 'tools', 'runtime/scripts']},
]

const SOURCE = /\.(?:[cm]?ts|[cm]?js|tsx)$/
function walk(dir: string, out: string[] = []): string[] {
  let names: string[]
  try { names = readdirSync(dir) } catch { return out }
  for (const name of names) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (SOURCE.test(name)) out.push(path)
  }
  return out
}

export function findDuplicates(root = process.cwd(), rules = RULES): {concept: string; file: string; line: number}[] {
  const found: {concept: string; file: string; line: number}[] = []
  const cache = new Map<string, string>()
  for (const rule of rules) {
    for (const base of rule.roots) for (const file of walk(join(root, base))) {
      const path = relative(root, file).split('\\').join('/')
      if (rule.allowed.includes(path) || path === 'tools/check-duplicates.ts') continue
      let text = cache.get(file)
      if (text === undefined) { text = readFileSync(file, 'utf8'); cache.set(file, text) }
      const match = rule.pattern.exec(text)
      if (match) found.push({concept: rule.concept, file: path, line: text.slice(0, match.index).split('\n').length})
    }
  }
  return found
}

if (import.meta.main) {
  const found = findDuplicates()
  for (const {concept, file, line} of found) console.error(`${file}:${line}: ${concept}`)
  if (found.length) {
    console.error(`check-duplicates: ${found.length} definition(s) outside their module (tools/check-duplicates.ts)`)
    process.exit(1)
  }
}
