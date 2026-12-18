import {gzip} from 'node:zlib'
import {promisify} from 'node:util'
import {Buffer} from 'node:buffer'

const compress = promisify(gzip)
const blockSize = 512

/** Unity custom packages use gzip-compressed tar, with each asset stored under its GUID. */
export function unityArchive(entries: ReadonlyMap<string, string | Uint8Array>) {
  const blocks: Buffer[] = []
  for (const [path, value] of entries) {
    const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value)
    const header = Buffer.alloc(blockSize)
    header.write(path, 0, 100, 'ascii')
    const directory = path.endsWith('/')
    header.write(directory ? '0000755\0' : '0000644\0', 100, 'ascii')
    header.write('0000000\0', 108, 'ascii')
    header.write('0000000\0', 116, 'ascii')
    header.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
    header.write('00000000000\0', 136, 'ascii')
    header.fill(32, 148, 156)
    header.write(directory ? '5' : '0', 156, 'ascii')
    header.write('ustar\x0000', 257, 'ascii')
    const checksum = header.reduce((sum, byte) => sum + byte, 0)
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
    blocks.push(header, bytes, Buffer.alloc((blockSize - bytes.length % blockSize) % blockSize))
  }
  return compress(Buffer.concat([...blocks, Buffer.alloc(2 * blockSize)]))
}
