// Binary assets stored compressed at build time (0.20.0, #169), read back by ./data/bytes `fetchBytes`. A plugin for
// Vite, Rollup and Rolldown (build only; the dev server serves the files plain, which the loader passes through) and
// the function under it for other pipelines. Node only; nothing here reaches a browser bundle.
//
// For hosts that send binary files as they are. On a host with the precompressed layout (precompressAssets with
// `bin` among the extensions, vercel.json rewrites) leave `.bin` plain: Brotli 11 is smaller and the browser decodes it.

import {gunzipSync, gzipSync} from 'node:zlib'

/** Gzip at `level` (default 9), checked to decode to the input. */
export function compressStored(bytes: Uint8Array, level = 9): Uint8Array {
  const zipped = gzipSync(bytes, {level})
  if (!gunzipSync(zipped).equals(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) throw new Error('compressStored: the copy does not decode to the input')
  return new Uint8Array(zipped.buffer, zipped.byteOffset, zipped.byteLength)
}

export interface StoredFile {fileName: string; bytes: number; stored: number; compressed: boolean; reason?: string}
export interface StoreCompressedOptions {
  /** The emitted assets to compress, by file name. Default `/\.bin$/i`. */
  include?: RegExp | ((fileName: string) => boolean)
  /** Gzip level, 1–9. Default 9. */
  level?: number
  /** A file is kept plain unless compressing saves at least this share of it. Default 0.02. */
  minSaving?: number
  /** Told of each asset considered, compressed or not (with why not). */
  onFile?: (file: StoredFile) => void
}
export interface StoreCompressedPlugin {
  name: string
  apply: 'build'
  enforce: 'post'
  generateBundle(this: unknown, options: unknown, bundle: Record<string, {type: string; fileName: string; source?: string | Uint8Array}>): void
  /** What the last build stored. */
  readonly files: readonly StoredFile[]
}

/**
 * Stores the matching emitted assets gzip-compressed. A file that already starts as gzip is left alone (the loader
 * would take it for stored), as is one that does not shrink by `minSaving`: `fetchBytes` reads both.
 *
 * ```ts
 * // vite.config.ts
 * plugins: [storeCompressed()]          // src: const bytes = await fetchBytes(surfaceUrl)  (./data/bytes)
 * ```
 */
export function storeCompressed(options: StoreCompressedOptions = {}): StoreCompressedPlugin {
  const include = options.include ?? /\.bin$/i
  const taken = (name: string) => typeof include === 'function' ? include(name) : include.test(name)
  const level = options.level ?? 9, minSaving = options.minSaving ?? 0.02
  let files: StoredFile[] = []
  return {
    name: 'orbcraft-store-compressed', apply: 'build', enforce: 'post',
    get files() { return files },
    generateBundle(_options, bundle) {
      files = []
      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !taken(item.fileName) || item.source === undefined) continue
        const bytes = typeof item.source === 'string' ? new TextEncoder().encode(item.source) : item.source
        let file: StoredFile
        if (bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) file = {fileName: item.fileName, bytes: bytes.length, stored: bytes.length, compressed: false, reason: 'already gzip'}
        else {
          const zipped = compressStored(bytes, level)
          if (zipped.length <= bytes.length * (1 - minSaving)) { item.source = zipped; file = {fileName: item.fileName, bytes: bytes.length, stored: zipped.length, compressed: true} }
          else file = {fileName: item.fileName, bytes: bytes.length, stored: bytes.length, compressed: false, reason: `saves less than ${minSaving * 100}%`}
        }
        files.push(file)
        options.onFile?.(file)
      }
    },
  }
}
