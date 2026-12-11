// Gives a chunk whose code a plugin changed after the bundler hashed it (copySharedChunks(), in generateBundle) a
// name whose hash follows its final code, and rewrites every reference to the old name. It runs at build time in
// Node; nothing here reaches a browser bundle.
//
// Rollup and Rolldown compute `[hash]` from the code that renderChunk returns. A chunk changed in generateBundle keeps
// a name that its old code earned, so the same file name could be served with two contents, one with the plugin and
// one without, and a cache that keeps hashed files for good (`Cache-Control: immutable`) would hand a browser the
// old one. Each changed chunk, and each chunk whose code names one that is renamed, gets a new hash in place of the
// old: of the same length and characters, so source map columns stay true, computed from the final code of the chunk
// and of every chunk its code names, directly or through others (the old names in that code stand for the code
// before the change, which their hashes followed). A name is then a function of the content written under it: the
// chunk's own code and the new names it carries, which are functions of the code of the chunks it names. A chunk
// whose name has no hash (`[name].js`) keeps it; its code is still rewritten.

import {createHash} from 'node:crypto'

/** The parts of an output file this reads and changes, as Rollup and Rolldown give them in generateBundle. */
export interface HashedChunk {
  type: 'chunk'
  fileName: string
  /** The name with the hash placeholder (`assets/a-!~{002}~.js`), as Rollup 3+ and Rolldown give it. */
  preliminaryFileName?: string
  sourcemapFileName?: string | null
  code: string
  map?: unknown
  imports: string[]
  dynamicImports: string[]
}
type File = HashedChunk | {type: 'asset'; fileName: string; source: string | Uint8Array}

/** A file renamed: its old name and its new one. */
export interface RenamedFile {from: string; to: string}
export interface RenameResult {
  renamed: RenamedFile[]
  /** Assets whose text named a renamed chunk: rewritten to the new name, their own names unchanged. */
  assets: string[]
}

export interface RenameOptions {
  /** `output.hashCharacters`; the default is the smallest of hex, base36 and base64 that holds the old hash. */
  hashCharacters?: 'base64' | 'base36' | 'hex'
  /**
   * Whether the bundle's keys move with the names (Rollup), or the bundler reads each chunk's `fileName` itself and
   * ignores assignments to the bundle (Rolldown, Vite 8).
   */
  moveKeys?: boolean
}

const ALPHABETS = {hex: '0123456789abcdef', base36: '0123456789abcdefghijklmnopqrstuvwxyz', base64: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'}
const PLACEHOLDER = /!~\{[\w$]+\}~/g
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const base = (fileName: string) => fileName.slice(fileName.lastIndexOf('/') + 1)
/** A file name in code: not part of a longer word or name. */
const naming = (fileName: string) => new RegExp(`(?<![\\w$-])${escape(base(fileName))}(?![\\w$-])`, 'g')

/** Where the hash is in a chunk's name: the name split around it, or null when the name has none. */
export function hashIn(chunk: Pick<HashedChunk, 'fileName' | 'preliminaryFileName'>): {parts: string[]; hash: string} | null {
  const preliminary = chunk.preliminaryFileName
  if (!preliminary) return null
  const parts = preliminary.split(PLACEHOLDER)
  if (parts.length < 2) return null
  const match = new RegExp(`^${parts.map(escape).join('(.+?)')}$`).exec(chunk.fileName)
  if (!match || !match.slice(1).every(hash => hash === match[1])) return null
  return {parts, hash: match[1]}
}

function encode(input: string, length: number, alphabet: string) {
  let out = ''
  for (let round = 0; out.length < length; round++) {
    for (const byte of createHash('sha256').update(`${round}\0`).update(input).digest()) {
      // Bytes past the largest multiple of the alphabet's length are skipped, so every character is as likely.
      if (byte < 256 - 256 % alphabet.length) out += alphabet[byte % alphabet.length]
      if (out.length === length) break
    }
  }
  return out
}

/**
 * Renames each changed chunk and each chunk whose code names a renamed one, as the head of this file has it, and
 * rewrites the names in the code, `imports` and `dynamicImports` of every chunk and the text of every asset.
 * `changed` holds the chunks whose code was changed after hashing, by their names at that time.
 */
export function renameChanged(bundle: Record<string, File>, changed: ReadonlySet<string>, options: RenameOptions = {}): RenameResult {
  const chunks = Object.values(bundle).filter((file): file is HashedChunk => file.type === 'chunk').sort((a, b) => a.fileName < b.fileName ? -1 : 1)
  const hashed = new Map<HashedChunk, {parts: string[]; hash: string}>()
  for (const chunk of chunks) { const at = hashIn(chunk); if (at) hashed.set(chunk, at) }
  // What each chunk's code names, among the chunks with a hash: only their names change.
  const names = new Map<HashedChunk, HashedChunk[]>()
  for (const chunk of chunks) names.set(chunk, chunks.filter(other => other !== chunk && hashed.has(other) && naming(other.fileName).test(chunk.code)))
  // The chunks to rename: changed ones with a hash, and those that name one of them, until none is added.
  const renaming = new Set(chunks.filter(chunk => changed.has(chunk.fileName) && hashed.has(chunk)))
  for (let grew = true; grew;) {
    grew = false
    for (const chunk of chunks) if (hashed.has(chunk) && !renaming.has(chunk) && names.get(chunk)!.some(other => renaming.has(other))) { renaming.add(chunk); grew = true }
  }
  if (!renaming.size) return {renamed: [], assets: []}
  const taken = new Set(Object.keys(bundle).map(name => name.toLowerCase()))
  const next = new Map<HashedChunk, string>()
  for (const chunk of renaming) {
    // The chunk and every chunk its code names, directly or through others, by old name: their code as it is now.
    const seen = new Set<HashedChunk>([chunk]), stack = [chunk]
    for (let current; (current = stack.pop());) for (const other of names.get(current)!) if (!seen.has(other)) { seen.add(other); stack.push(other) }
    const input = chunk.fileName + '\0\0' + [...seen].sort((a, b) => a.fileName < b.fileName ? -1 : 1).map(file => `${file.fileName}\0${file.code}`).join('\0\0')
    const {parts, hash} = hashed.get(chunk)!
    const alphabet = ALPHABETS[options.hashCharacters ?? (/^[0-9a-f]+$/.test(hash) ? 'hex' : /^[0-9a-z]+$/.test(hash) ? 'base36' : 'base64')]
    // A new name never equals the old one, nor another file's (as Rollup compares them, ignoring case).
    let fresh = hash, salt = ''
    while (fresh === hash || taken.has(parts.join(fresh).toLowerCase())) { fresh = encode(input + salt, hash.length, alphabet); salt += '\0' }
    const name = parts.join(fresh)
    taken.add(name.toLowerCase())
    next.set(chunk, name)
  }
  const renamed = [...next].map(([chunk, to]) => ({from: chunk.fileName, to}))
  const replace = (text: string) => {
    let out = text
    for (const {from, to} of renamed) out = out.replace(naming(from), base(to))
    return out
  }
  const map = new Map(renamed.map(({from, to}) => [from, to]))
  const assets: string[] = []
  for (const file of Object.values(bundle)) {
    if (file.type === 'asset') {
      if (typeof file.source === 'string' && renamed.some(({from}) => naming(from).test(file.source as string))) { file.source = replace(file.source); assets.push(file.fileName) }
      continue
    }
    if (renamed.some(({from}) => naming(from).test(file.code))) file.code = replace(file.code)
    if (file.imports.some(name => map.has(name))) file.imports = file.imports.map(name => map.get(name) ?? name)
    if (file.dynamicImports.some(name => map.has(name))) file.dynamicImports = file.dynamicImports.map(name => map.get(name) ?? name)
  }
  for (const [chunk, to] of next) {
    const from = chunk.fileName
    chunk.fileName = to
    if (chunk.sourcemapFileName) chunk.sourcemapFileName = chunk.sourcemapFileName.replace(naming(from), base(to))
    const sourceMap = chunk.map as {file?: unknown} | null | undefined
    if (sourceMap && typeof sourceMap.file === 'string') sourceMap.file = sourceMap.file.replace(naming(from), base(to))
    if (options.moveKeys ?? true) { delete bundle[from]; bundle[to] = chunk }
  }
  return {renamed, assets}
}
