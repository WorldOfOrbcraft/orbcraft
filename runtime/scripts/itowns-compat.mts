#!/usr/bin/env node
import {applyPatch, parsePatch, reversePatch} from 'diff'
import {randomUUID} from 'node:crypto'
import {readFile, rename, rm, writeFile} from 'node:fs/promises'
import {dependencyRoot} from './dependency-root.mjs'

async function exactDependency(name: string, version: string, parent?: URL) {
  const root = await dependencyRoot(name, parent)
  const actual = JSON.parse(await readFile(new URL('package.json', root), 'utf8')).version
  if (actual !== version) throw Error(`Orbcraft compatibility requires ${name}@${version}; installed ${actual}. Pin it in the host package.json: "overrides": {"${name}": "${version}"}`)
  return root
}

// --help as every orbcraft command takes it (0.20.0, #176): usage on stdout, exit 0; anything else unknown: usage on stderr, exit 2.
const USAGE = 'Usage: orbcraft-compat [itowns|procedural-planets]\n  applies the patches the library needs to the pinned dependency (default both)\n  --help  this text'
const target = process.argv[2]
if (['--help', '-h'].includes(target)) {console.log(USAGE); process.exit(0)}
if (target && !['itowns', 'procedural-planets'].includes(target)) {console.error(USAGE); process.exit(2)}
const edits: [URL,string][] = []
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
for (const [spec, file] of Object.entries(manifest.patchedDependencies)) {
  const split = spec.lastIndexOf('@')
  const name = spec.slice(0, split)
  const group = name === '@itowns/geographic' ? 'itowns' : name
  if (target && target !== group) continue
  const parent = name === '@itowns/geographic' ? await dependencyRoot('itowns') : undefined
  const root = await exactDependency(name, spec.slice(split + 1), parent)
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
console.log(`Orbcraft compatibility verified for ${target ?? 'itowns and procedural-planets'} (${edits.length} files changed)`)
