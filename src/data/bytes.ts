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

export interface StoredDecoder {
  name: string
  /** Whether bytes start as this format does (its magic number). */
  test(bytes: Uint8Array): boolean
  decode(bytes: Uint8Array): Promise<Uint8Array>
}

/** Whether bytes start as a gzip member does: `1f 8b` and the deflate method `08`. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 18 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08
}

/** Inflates with the platform's DecompressionStream (browsers, Node 18+, Bun, Deno). */
export async function inflateBytes(bytes: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw' = 'gzip'): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error(`inflateBytes: no DecompressionStream to read ${format}`)
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const DECODERS: StoredDecoder[] = [{name: 'gzip', test: isGzip, decode: bytes => inflateBytes(bytes, 'gzip')}]

/** Adds a stored format, tried before the built-in gzip (a later one of the same name replaces it). */
export function registerStoredDecoder(decoder: StoredDecoder): void {
  const at = DECODERS.findIndex(each => each.name === decoder.name)
  if (at >= 0) DECODERS.splice(at, 1)
  DECODERS.unshift(decoder)
}
/** The stored format bytes are in (by their first bytes), or null when they are plain. */
export function storedEncoding(bytes: Uint8Array): string | null {
  return DECODERS.find(decoder => decoder.test(bytes))?.name ?? null
}

export interface StoredBytesOptions {
  /**
   * `auto` (the default): decode a recognised format, pass anything else; a format's name: decode as that, failing on
   * other bytes; `none`: pass the bytes.
   */
  encoding?: 'auto' | 'none' | string
}

/** The bytes as built: decoded when stored compressed, as they are otherwise. */
export async function decodeStoredBytes(bytes: Uint8Array, options: StoredBytesOptions = {}): Promise<Uint8Array> {
  const encoding = options.encoding ?? 'auto'
  if (encoding === 'none') return bytes
  const decoder = encoding === 'auto' ? DECODERS.find(each => each.test(bytes)) : DECODERS.find(each => each.name === encoding)
  if (!decoder) {
    if (encoding === 'auto') return bytes
    throw new TypeError(`decodeStoredBytes: no decoder ${encoding} (known: ${DECODERS.map(each => each.name).join(', ')})`)
  }
  if (encoding !== 'auto' && !decoder.test(bytes)) throw new Error(`decodeStoredBytes: the bytes are not ${encoding}`)
  return decoder.decode(bytes)
}

export interface FetchBytesOptions extends StoredBytesOptions {
  init?: RequestInit
  /** Default the global fetch. */
  fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>
}

/** Fetches a binary asset and returns its bytes as built (see decodeStoredBytes). A status other than 2xx throws. */
export async function fetchBytes(url: string | URL, options: FetchBytesOptions = {}): Promise<Uint8Array> {
  const response = await (options.fetch ?? fetch)(url, options.init)
  if (!response.ok) throw new Error(`fetchBytes: ${String(url)}: ${response.status}`)
  return decodeStoredBytes(new Uint8Array(await response.arrayBuffer()), options)
}
