import {inflateStream, isGzip} from './gzip'
import {readBoundedStream} from './stream'

/** TIFF Deflate normally has a zlib header. Some writers use a gzip wrapper. */
export function inflateTiff(block: Uint8Array, bytes: number) {
  const stream = inflateStream(block, isGzip(block) ? 'gzip' : 'deflate')
  return readBoundedStream(stream, bytes, undefined, {expectedBytes: bytes})
}
