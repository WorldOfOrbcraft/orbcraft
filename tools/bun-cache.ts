#!/usr/bin/env bun
// Finds patched dependencies whose unpatched copy in Bun's global cache already
// holds the patch. Bun applies a patch to that copy when it builds the patched
// one, so such a copy makes `bun install` fail with "hunk #1 does not apply".
// It happens when a file in node_modules that is a hard link into the cache (a
// checkout on the cache's volume) is written in place. Needs no installed
// dependency, since it runs when `bun install` cannot.
//
//   bun tools/bun-cache.ts          report
//   bun tools/bun-cache.ts --fix    remove the damaged copies; the next
//                                    install downloads them again
import {existsSync, readFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

const fix = process.argv.includes('--fix')
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const cache = process.env.BUN_INSTALL_CACHE_DIR
  || execFileSync(process.execPath, ['pm', 'cache'], {encoding: 'utf8'}).trim()

type Hunk = {before: string[]; after: string[]}
type PatchFile = {path: string; hunks: Hunk[]}
function hunks(patch: string) {
  const files: PatchFile[] = []
  let file: PatchFile | undefined
  let hunk: Hunk | undefined
  for (const line of patch.split('\n')) {
    if (line.startsWith('--- a/')) files.push(file = {path: line.slice(6), hunks: []})
    else if (line.startsWith('+++ ') || line.startsWith('diff ') || line.startsWith('index ')) continue
    else if (line.startsWith('@@')) {
      if (!file) throw Error('Patch hunk without filename')
      file.hunks.push(hunk = {before: [], after: []})
    }
    else if (hunk && line.startsWith('-')) hunk.before.push(line.slice(1))
    else if (hunk && line.startsWith('+')) hunk.after.push(line.slice(1))
    else if (hunk && line.startsWith(' ')) { hunk.before.push(line.slice(1)); hunk.after.push(line.slice(1)) }
  }
  return files
}

let damaged = 0
for (const [spec, patchFile] of Object.entries(manifest.orbcraftLegacyPatches ?? {})) {
  const split = spec.lastIndexOf('@')
  const name = spec.slice(0, split)
  const version = spec.slice(split + 1)
  const entry = join(cache, `${name}@${version}@@@1`)
  if (!existsSync(entry)) { console.log(`${spec}: not cached`); continue }
  const patch = readFileSync(new URL('../' + patchFile, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const patched = hunks(patch).some(({path, hunks}) => {
    const target = join(entry, path)
    if (!existsSync(target)) return false
    const text = readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
    return hunks.some(({before, after}) => text.includes(after.join('\n')) && !text.includes(before.join('\n')))
  })
  if (!patched) { console.log(`${spec}: unpatched copy is intact`); continue }
  damaged++
  console.log(`${spec}: the unpatched copy in ${entry} already holds ${patchFile}`)
  if (!fix) continue
  rmSync(join(cache, name, `${version}@@@1`), {force: true, recursive: true})
  rmSync(entry, {force: true, recursive: true})
  console.log(`${spec}: removed; the next bun install downloads it again`)
}
if (damaged && !fix) {
  console.log('Run `bun tools/bun-cache.ts --fix` to remove the damaged copies.')
  process.exitCode = 1
}
