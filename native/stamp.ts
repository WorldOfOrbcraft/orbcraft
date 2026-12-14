// Build stamps shared by every native build script: a prebuilt WASM artifact is
// valid only while the hash of its sources and the hash of its bytes both match
// what the last `build` recorded. Text is hashed with LF line endings so that a
// Windows checkout and a Linux checkout agree.
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

export const hashBytes = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const text = (root: string, path: string) => readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n')

/** One digest over several source files, joined by a newline (one file: its own hash). */
export function hashSources(paths: readonly string[], root = '.') {
  return hashBytes(paths.map(path => text(root, path)).join('\n'))
}

/** `sha256sum`-style lines, one per file. Binary files are hashed as bytes, the rest as LF text. */
export function stampLines(paths: readonly string[], binary: readonly string[], root = '.') {
  return paths.map(path => (binary.includes(path) ? hashBytes(readFileSync(resolve(root, path))) : hashBytes(text(root, path))) + '  ' + path + '\n').join('')
}

/** Write the stamp after a build, or fail when the recorded stamp no longer matches. */
export function verifyStamp(file: string, expected: string, build: boolean, hint: string) {
  if (build) return writeFileSync(file, expected)
  let recorded = ''
  try {recorded = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')} catch {}
  if (recorded !== expected) throw Error(hint)
}
