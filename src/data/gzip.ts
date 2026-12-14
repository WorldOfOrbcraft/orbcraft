// Gzip recognition and inflation: the one implementation in the library (audit group 14). `./data/bytes` builds its
// stored-decoder registry on it, `./data/stream` and `./data/verified` bound it, `./data/mvt` and `./site` and
// `./bundler` test with it. Dependency-free so the MVT entry gains only these few lines.

/** The smallest gzip member: a 10-byte header and an 8-byte trailer around an empty deflate stream. */
export const GZIP_MIN_BYTES = 18

/** Whether the first bytes seen (two or more) could open a gzip member: `1f 8b`, then the deflate method `08` when
 * a third byte is given. For a file head read on its own; whole bodies use `isGzip`.
 */
export function startsAsGzip(head: ArrayBuffer | Uint8Array): boolean {
  const view = head instanceof Uint8Array ? head : new Uint8Array(head)
  return view.byteLength >= 2 && view[0] === 0x1f && view[1] === 0x8b && (view.byteLength < 3 || view[2] === 0x08)
}

/** Whether bytes are a gzip member: at least 18 bytes starting `1f 8b 08`. A shorter body or another method is not
 * gzip and is read as plain bytes.
 */
export function isGzip(bytes: ArrayBuffer | Uint8Array): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return view.byteLength >= GZIP_MIN_BYTES && view[0] === 0x1f && view[1] === 0x8b && view[2] === 0x08
}

export type InflateFormat = 'gzip' | 'deflate' | 'deflate-raw'

/** The inflated stream of owned bytes, without copying them into a Blob. Throws where there is no DecompressionStream. */
export function inflateStream(bytes: ArrayBuffer | Uint8Array, format: InflateFormat = 'gzip'): ReadableStream<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error(`inflateBytes: no DecompressionStream to read ${format}`)
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const source = new ReadableStream<BufferSource>({start(stream) {stream.enqueue(view as Uint8Array<ArrayBuffer>); stream.close()}})
  return source.pipeThrough(new DecompressionStream(format)) as ReadableStream<Uint8Array>
}

/** Inflates with the platform's DecompressionStream (browsers, Node 18+, Bun, Deno). Unbounded: use
 * `decodeGzipBytes` from `./data/stream` or `decodeStoredBytes({maximumBytes})` for untrusted input.
 */
export async function inflateBytes(bytes: ArrayBuffer | Uint8Array, format: InflateFormat = 'gzip'): Promise<Uint8Array> {
  return new Uint8Array(await new Response(inflateStream(bytes, format) as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer())
}
