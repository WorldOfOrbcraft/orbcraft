#!/usr/bin/env node
import {randomUUID} from 'node:crypto'
import {readFile, rename, rm, writeFile} from 'node:fs/promises'
import {dependencyRoot} from './dependency-root.mjs'

async function installedDependency(name: string, parent?: URL) {
  try {
    return await dependencyRoot(name, parent)
  } catch (error) {
    if (error instanceof Error && 'code' in error &&
        (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND')) return undefined
    throw error
  }
}

async function exactDependency(name: string, version: string, parent?: URL) {
  const root = await installedDependency(name, parent)
  if (!root) return undefined
  const actual = JSON.parse(await readFile(new URL('package.json', root), 'utf8')).version
  if (actual !== version) return undefined
  return root
}

type Hunk = {oldStart: number, newStart: number, oldLines: string[], newLines: string[]}
type Patch = {file: string, hunks: Hunk[]}

// Accept only ordinary same-file unified diffs. Unsupported input must never
// silently turn into a partial patch.
function parsePatch(source: string): Patch[] {
  const lines = source.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const patches: Patch[] = []
  let i = 0
  const invalid = (): never => {throw Error(`Unsupported patch at line ${i + 1}`)}
  while (i < lines.length) {
    if (!lines[i++].startsWith('diff --git ')) invalid()
    while (i < lines.length && lines[i].startsWith('index ')) i++
    const old = /^--- a\/(.+)$/.exec(lines[i++] ?? '')
    const next = /^\+\+\+ b\/(.+)$/.exec(lines[i++] ?? '')
    if (!old || !next || old[1] !== next[1] || old[1].split('/').some(part => !part || part === '.' || part === '..') || old[1].includes('\\')) invalid()
    const patch: Patch = {file: old![1], hunks: []}
    while (i < lines.length && lines[i].startsWith('@@ ')) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(lines[i++]!)
      if (!header) invalid()
      const oldCount = Number(header![2] ?? 1), newCount = Number(header![4] ?? 1)
      const hunk: Hunk = {oldStart: Number(header![1]), newStart: Number(header![3]), oldLines: [], newLines: []}
      while (i < lines.length && /^[ +\-]/.test(lines[i])) {
        const line = lines[i++]
        let text = line.slice(1) + '\n'
        if (lines[i] === '\\ No newline at end of file') {text = text.slice(0, -1); i++}
        if (line[0] !== '+') hunk.oldLines.push(text)
        if (line[0] !== '-') hunk.newLines.push(text)
      }
      if (hunk.oldLines.length !== oldCount || hunk.newLines.length !== newCount ||
          (oldCount > 0 && hunk.oldStart === 0) || (newCount > 0 && hunk.newStart === 0)) invalid()
      patch.hunks.push(hunk)
    }
    if (!patch.hunks.length) invalid()
    patches.push(patch)
  }
  if (!patches.length) invalid()
  return patches
}

function applyPatch(source: string, patch: Patch, reverse = false): string | false {
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const output: string[] = []
  let cursor = 0
  for (const hunk of patch.hunks) {
    const expected = reverse ? hunk.newLines : hunk.oldLines
    const replacement = reverse ? hunk.oldLines : hunk.newLines
    const start = reverse ? hunk.newStart : hunk.oldStart
    const index = expected.length === 0 ? start : start - 1
    if (index < cursor || index > lines.length || expected.some((line, n) => lines[index + n] !== line)) return false
    output.push(...lines.slice(cursor, index), ...replacement)
    cursor = index + expected.length
  }
  output.push(...lines.slice(cursor))
  return output.join('')
}

// --help as every orbcraft command takes it (0.20.0, #176): usage on stdout, exit 0; anything else unknown: usage on stderr, exit 2.
const USAGE = 'Usage: orbcraft-compat [itowns|procedural-planets]\n  applies matching legacy patches only (default both)\n  --help  this text'
const target = process.argv[2]
if (['--help', '-h'].includes(target)) {console.log(USAGE); process.exit(0)}
if (target && !['itowns', 'procedural-planets'].includes(target)) {console.error(USAGE); process.exit(2)}
const edits: [URL,string][] = []
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
for (const [spec, file] of Object.entries(manifest.orbcraftLegacyPatches)) {
  const split = spec.lastIndexOf('@')
  const name = spec.slice(0, split)
  const group = name === '@itowns/geographic' ? 'itowns' : name
  if (target && target !== group) continue
  const parent = name === '@itowns/geographic' ? await installedDependency('itowns') : undefined
  if (name === '@itowns/geographic' && !parent) continue
  const root = await exactDependency(name, spec.slice(split + 1), parent)
  if (!root) continue
  const patch = await readFile(new URL('../' + file, import.meta.url), 'utf8')
  for (const change of parsePatch(patch)) {
    const url = new URL(change.file.split('/').map(encodeURIComponent).join('/'), root)
    const before = await readFile(url, 'utf8')
    if (applyPatch(before, change, true) !== false) continue
    const after = applyPatch(before, change)
    if (after === false) throw Error(`Unexpected dependency contents in ${url.href}`)
    edits.push([url, after])
  }
}

for (const [url, code] of edits) {
  // Replace the installed file so Bun's hard-linked cache keeps the original.
  const temporary = new URL(url.href + '.' + randomUUID())
  try {
    await writeFile(temporary, code, {flag: 'wx'})
    await rename(temporary, url)
  } finally {
    await rm(temporary, {force: true})
  }
}
console.log(`Orbcraft legacy patches checked for ${target ?? 'itowns and procedural-planets'} (${edits.length} files changed)`)
