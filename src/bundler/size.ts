// Compressed sizes and checked compression (0.23.0, audit group 15): one set of parameters, Brotli quality 11 with
// the size hint and gzip level 9, for every measurement and every copy the library writes. precompressAssets and
// storeCompressed write through `compressChecked*`; the first-screen budget, tools/perf and the size reports measure
// through `compressedSize`. Before 0.23.0 some tools measured Brotli at zlib's default quality, so their numbers
// were not comparable with what precompressAssets uploads. Node only (node:zlib).

import {promisify} from 'node:util'
import {brotliCompress, brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzip, gzipSync, type BrotliOptions} from 'node:zlib'

export type SizeEncoding = 'br' | 'gzip' | 'identity'
/** Brotli quality of every copy and measurement unless asked otherwise. */
export const BROTLI_QUALITY = 11
/** Gzip level of every copy and measurement unless asked otherwise. */
export const GZIP_LEVEL = 9

const toBytes = (data: string | Uint8Array): Uint8Array => typeof data === 'string' ? Buffer.from(data) : data

/** node:zlib options for Brotli at `quality` (default 11) with the input's size as hint. */
export function brotliOptions(byteLength: number, quality = BROTLI_QUALITY): BrotliOptions {
  if (!Number.isInteger(quality) || quality < 0 || quality > 11) throw new RangeError(`Brotli quality ${quality} is not an integer from 0 to 11`)
  return {params: {[constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: byteLength}}
}
function gzipLevel(level = GZIP_LEVEL) {
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new RangeError(`Gzip level ${level} is not an integer from 0 to 9`)
  return level
}

export interface CompressOptions {
  /** `br` (the default), `gzip` or `identity` (the input as it is). */
  encoding?: SizeEncoding
  /** Brotli quality 0–11 (default 11) or gzip level 0–9 (default 9). */
  level?: number
}

/** The bytes compressed as `encoding` says (Brotli 11 by default). */
export function compressSync(data: string | Uint8Array, options: CompressOptions = {}): Uint8Array {
  const bytes = toBytes(data), encoding = options.encoding ?? 'br'
  if (encoding === 'identity') return bytes
  return encoding === 'br' ? brotliCompressSync(bytes, brotliOptions(bytes.length, options.level)) : gzipSync(bytes, {level: gzipLevel(options.level)})
}

/** Bytes of `data` once compressed (Brotli 11 by default; `identity` is its own length). */
export function compressedSize(data: string | Uint8Array, options: CompressOptions = {}): number {
  return (options.encoding ?? 'br') === 'identity' ? toBytes(data).length : compressSync(data, options).length
}

/** Bytes as they are, gzip 9 and Brotli 11: the three columns of every size report. */
export function compressedSizes(data: string | Uint8Array): {bytes: number; gzip: number; brotli: number} {
  const bytes = toBytes(data)
  return {bytes: bytes.length, gzip: compressedSize(bytes, {encoding: 'gzip'}), brotli: compressedSize(bytes, {encoding: 'br'})}
}

const equal = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
const decodes = (encoded: Uint8Array, encoding: 'br' | 'gzip', bytes: Uint8Array) => equal(encoding === 'br' ? brotliDecompressSync(encoded) : gunzipSync(encoded), bytes)

/** Compresses and checks that the copy decodes to the input, or throws (`label` names the file in the error). */
export function compressCheckedSync(bytes: Uint8Array, encoding: 'br' | 'gzip', level?: number, label = 'the copy'): Uint8Array {
  const encoded = compressSync(bytes, {encoding, level})
  if (!decodes(encoded, encoding, bytes)) throw new Error(`${label} does not decode to its bytes (${encoding})`)
  return encoded
}

const brotliAsync = /* @__PURE__ */ promisify(brotliCompress), gzipAsync = /* @__PURE__ */ promisify(gzip)
/** `compressCheckedSync` on the zlib thread pool, for many files at once. */
export async function compressChecked(bytes: Uint8Array, encoding: 'br' | 'gzip', level?: number, label = 'the copy'): Promise<Uint8Array> {
  const encoded = encoding === 'br' ? await brotliAsync(bytes, brotliOptions(bytes.length, level)) : await gzipAsync(bytes, {level: gzipLevel(level)})
  if (!decodes(encoded, encoding, bytes)) throw new Error(`${label} does not decode to its bytes (${encoding})`)
  return encoded
}
