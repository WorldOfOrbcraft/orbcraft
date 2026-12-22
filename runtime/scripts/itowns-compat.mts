#!/usr/bin/env node
import {randomUUID} from 'node:crypto'
import {readFile, rename, rm, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'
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

type Patch = {oldFileName?: string}
type PatchTools = {
  applyPatch: (source: string, patch: Patch) => string | false
  parsePatch: (source: string) => Patch[]
  reversePatch: (patch: Patch) => Patch
}

function loadPatchTools(spec: string): PatchTools {
  const require = createRequire(join(process.cwd(), 'package.json'))
  const hint = `Patching ${spec} requires diff. Run npm install -D diff@latest in the host project, then rerun orbcraft-compat.`
  let tools: Partial<PatchTools>
  try {
    tools = require('diff') as Partial<PatchTools>
  } catch (error) {
    throw new Error(hint, {cause: error})
  }
  const {applyPatch, parsePatch, reversePatch} = tools
  if (typeof applyPatch !== 'function' || typeof parsePatch !== 'function' || typeof reversePatch !== 'function') {
    throw new Error(hint)
  }
  return {applyPatch, parsePatch, reversePatch}
}

// --help as every orbcraft command takes it (0.20.0, #176): usage on stdout, exit 0; anything else unknown: usage on stderr, exit 2.
const USAGE = 'Usage: orbcraft-compat [itowns|procedural-planets]\n  applies matching legacy patches only (default both)\n  --help  this text'
const target = process.argv[2]
if (['--help', '-h'].includes(target)) {console.log(USAGE); process.exit(0)}
if (target && !['itowns', 'procedural-planets'].includes(target)) {console.error(USAGE); process.exit(2)}
const edits: [URL,string][] = []
let patchTools: PatchTools | undefined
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
  const {applyPatch, parsePatch, reversePatch} = patchTools ??= loadPatchTools(spec)
  const patch = await readFile(new URL('../' + file, import.meta.url), 'utf8')
  for (const change of parsePatch(patch)) {
    if (!change.oldFileName) throw Error("Missing patch filename")
    const url = new URL(change.oldFileName.slice(2), root)
    const before = await readFile(url, 'utf8')
    if (applyPatch(before, reversePatch(change)) !== false) continue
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
