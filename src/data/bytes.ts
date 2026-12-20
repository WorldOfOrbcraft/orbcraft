// Binary assets stored compressed (0.20.0, #169): what the build compressed (./bundler `storeCompressed`, or any gzip
// file), the loader inflates; what arrives plain — the dev server's files, or a host that sent the file with
// Content-Encoding and the browser already decoded — is returned as it is. One function in place of each site's
// `fetch` + magic-number test + `DecompressionStream` (lands-between, and toril before it moved to Brotli rewrites).
//
// Which way to compress: on a host with the precompressed layout (vercel.json rewrites, ./bundler precompressAssets
// with `.bin` among the extensions) the transfer is smaller (Brotli 11) and the browser decodes natively, so files stay
// plain and this loader passes them through. Stored compression is for hosts that send `.bin` as it is (static hosts
// without rewrites): the upload and the transfer are then the gzip size, and the page inflates.
//
// Extension point: `registerStoredDecoder({name, test, decode})` adds a stored format (zstd through WebAssembly, say)
// that `decodeStoredBytes(…, {encoding: 'auto'})` recognises by its first bytes.

import {ByteLimitError, decodeGzipBytes, readBoundedStream} from './stream'
import {inflateBytes, isGzip} from './gzip'

// The gzip test and inflation live in ./gzip (the one implementation); re-exported here as they were since 0.20.0.
export {GZIP_MIN_BYTES, inflateBytes, inflateStream, isGzip, startsAsGzip, type InflateFormat} from './gzip'

export interface StoredDecoder {
  name: string
  /** Whether bytes start as this format does (its magic number). */
  test(bytes: Uint8Array): boolean
  decode(bytes: Uint8Array, maximumBytes?: number): Promise<Uint8Array>
}

const DECODERS: StoredDecoder[] = [{name: 'gzip', test: isGzip, decode: async (bytes, limit) =>
  limit === undefined ? inflateBytes(bytes, 'gzip') : new Uint8Array(await decodeGzipBytes(bytes, limit))}]

/**
 * Adds a stored format, tried before the built-in gzip (a later one of the same name replaces it). Returns the undo
 * (0.48): it takes this decoder out and puts back the one of the same name it replaced (the built-in gzip among them) at
 * the same place from the end of the list; after a later registration of the name it does nothing.
 */
export function registerStoredDecoder(decoder: StoredDecoder): () => void {
  const at = DECODERS.findIndex(each => each.name === decoder.name)
  const fromEnd = DECODERS.length - 1 - at, replaced = at >= 0 ? DECODERS.splice(at, 1)[0] : undefined
  DECODERS.unshift(decoder)
  return () => {
    const i = DECODERS.indexOf(decoder)
    if (i < 0) return
    DECODERS.splice(i, 1)
    if (replaced) DECODERS.splice(Math.max(0, DECODERS.length - fromEnd), 0, replaced)
  }
}
/** The stored format bytes are in (by their first bytes), or null when they are plain. */
export function storedEncoding(bytes: Uint8Array): string | null {
  return DECODERS.find(decoder => decoder.test(bytes))?.name ?? null
}

export interface StoredBytesOptions {
  /** Limit plain or inflated bytes. Custom decoders must enforce this during expansion too. */
  maximumBytes?: number
  /**
   * `auto` (the default): decode a recognised format, pass anything else; a format's name: decode as that, failing on
   * other bytes; `none`: pass the bytes.
   */
  encoding?: 'auto' | 'none' | string
}

/** The bytes as built: decoded when stored compressed, as they are otherwise. */
export async function decodeStoredBytes(bytes: Uint8Array, options: StoredBytesOptions = {}): Promise<Uint8Array> {
  const checked = (data: Uint8Array) => {
    const limit = options.maximumBytes
    if (limit !== undefined && data.length > limit) throw new ByteLimitError('Decoded asset exceeds ' + limit + ' bytes', limit)
    return data
  }
  validateLimit(options.maximumBytes)
  const encoding = options.encoding ?? 'auto'
  if (encoding === 'none') return checked(bytes)
  const decoder = encoding === 'auto' ? DECODERS.find(each => each.test(bytes)) : DECODERS.find(each => each.name === encoding)
  if (!decoder) {
    if (encoding === 'auto') return checked(bytes)
    throw new TypeError(`decodeStoredBytes: no decoder ${encoding} (known: ${DECODERS.map(each => each.name).join(', ')})`)
  }
  if (encoding !== 'auto' && !decoder.test(bytes)) throw new Error(`decodeStoredBytes: the bytes are not ${encoding}`)
  return checked(await decoder.decode(bytes, options.maximumBytes))
}

function validateLimit(value?: number) {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new RangeError('Invalid asset byte limit')
}

export interface FetchBytesOptions extends StoredBytesOptions {
  /** Limit response body bytes before stored decoding. Defaults to maximumBytes. */
  maximumEncodedBytes?: number
  init?: RequestInit
  /** Default the global fetch. */
  fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>
}

/** Fetches a binary asset and returns its bytes as built (see decodeStoredBytes). A status other than 2xx throws. */
export async function fetchBytes(url: string | URL, options: FetchBytesOptions = {}): Promise<Uint8Array> {
  const limit = options.maximumEncodedBytes ?? options.maximumBytes
  validateLimit(limit)
  validateLimit(options.maximumBytes)
  const response = await (options.fetch ?? fetch)(url, options.init)
  if (!response.ok) throw new Error(`fetchBytes: ${String(url)}: ${response.status}`)
  const body = limit === undefined ? await response.arrayBuffer()
    : response.body ? await readBoundedStream(response.body, limit, options.init?.signal ?? undefined) : new ArrayBuffer(0)
  return decodeStoredBytes(new Uint8Array(body), options)
}
