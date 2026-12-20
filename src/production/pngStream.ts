import {open, type FileHandle} from 'node:fs/promises'
import {crc32, createDeflate, deflateSync} from 'node:zlib'
import {srgbIcc, type ColourMode} from './color'

/**
 * PNG for images larger than memory: rows are filtered (Sub) and deflated as they arrive, so a 600 dpi A0 poster
 * needs only one band of pixels at a time. Metadata follows the PNG 3rd edition: `pHYs` for print resolution, and
 * either `sRGB` (+ `gAMA`/`cHRM` fallbacks) or an embedded `iCCP` sRGB profile. Pixels are 8-bit RGB or RGBA.
 */
export interface PngMetadata {
  /** Dots per inch written to pHYs (stored as pixels per metre). */
  dpi?: number
  colour?: ColourMode
  /** Latin-1 tEXt entries, e.g. Software or Source. */
  text?: Readonly<Record<string, string>>
}

function chunk(tag: string, data: Uint8Array) {
  const out = Buffer.allocUnsafe(12 + data.length)
  out.writeUInt32BE(data.length)
  out.write(tag, 4, 'ascii')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, out.length - 4)), out.length - 4)
  return out
}

/** Header and metadata chunks up to (not including) the first IDAT. */
export function pngHead(width: number, height: number, channels: 3 | 4, meta: PngMetadata = {}) {
  if (![width, height].every(v => Number.isInteger(v) && v > 0 && v < 2 ** 31)) throw RangeError('Invalid PNG dimensions')
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  head[9] = channels === 4 ? 6 : 2
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head)]
  if (meta.colour === 'print-safe') {
    const name = Buffer.from('sRGB IEC61966-2.1\0\0', 'latin1')
    parts.push(chunk('iCCP', Buffer.concat([name, deflateSync(srgbIcc(), {level: 9})])))
  } else if (meta.colour === 'srgb') {
    parts.push(chunk('sRGB', Uint8Array.of(0)))
    const gama = Buffer.alloc(4); gama.writeUInt32BE(45455)
    parts.push(chunk('gAMA', gama))
    const chrm = Buffer.alloc(32)
    ;[31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000].forEach((v, i) => chrm.writeUInt32BE(v, 4*i))
    parts.push(chunk('cHRM', chrm))
  }
  if (meta.dpi !== undefined) {
    if (!(meta.dpi > 0 && meta.dpi <= 100000)) throw RangeError('Invalid dpi')
    const phys = Buffer.alloc(9), ppm = Math.round(meta.dpi/.0254)
    phys.writeUInt32BE(ppm); phys.writeUInt32BE(ppm, 4); phys[8] = 1
    parts.push(chunk('pHYs', phys))
  }
  for (const [key, value] of Object.entries(meta.text ?? {})) {
    if (!/^[\x20-\x7e]{1,79}$/.test(key) || /[^\x09\x0a\x20-\x7e\xa0-\xff]/.test(value)) throw RangeError('Invalid PNG text')
    parts.push(chunk('tEXt', Buffer.from(key + '\0' + value, 'latin1')))
  }
  return Buffer.concat(parts)
}

/** Sub-filtered scanline bytes for rows of `channels` bytes per pixel. */
function filterRows(rows: Uint8Array, width: number, channels: number) {
  const stride = width*channels, count = rows.length/stride
  const out = Buffer.allocUnsafe(count*(stride + 1))
  for (let y = 0; y < count; y++) {
    const at = y*(stride + 1)
    out[at] = 1
    const row = rows.subarray(y*stride, (y + 1)*stride)
    out.set(row, at + 1)
    for (let i = stride - 1; i >= channels; i--) out[at + 1 + i] = (row[i] - row[i - channels]) & 255
  }
  return out
}

export interface PngWriter {
  /** Append whole rows, top to bottom; `rows.length` must be a multiple of width × channels. */
  write(rows: Uint8Array): Promise<void>
  /** Flush, append IEND and close. Throws if fewer rows than `height` arrived. */
  end(): Promise<{bytes: number}>
  /** Close without finishing; the caller removes the partial file. */
  abort(): Promise<void>
}

/** Stream a PNG to a new file (`wx`). Output bytes are a pure function of the pixels and metadata. */
export async function createPngWriter(path: string, width: number, height: number, channels: 3 | 4, meta: PngMetadata = {}): Promise<PngWriter> {
  const head = pngHead(width, height, channels, meta)
  const file: FileHandle = await open(path, 'wx')
  let written = 0, rowsIn = 0, closed = false
  const deflate = createDeflate({level: 6, chunkSize: 1 << 18})
  // IDAT boundaries must not depend on when zlib emits data: cut the stream into fixed 1 MiB chunks.
  const IDAT = 1 << 20
  const pending: Buffer[] = []
  let pendingBytes = 0
  let failure: unknown
  deflate.on('data', (data: Buffer) => { pending.push(data); pendingBytes += data.length })
  deflate.on('error', error => { failure = error })
  const flushChunks = async (final = false) => {
    while (pendingBytes >= IDAT || final && pendingBytes) {
      const all = pending.length > 1 ? Buffer.concat(pending.splice(0)) : pending.shift()!
      const take = Math.min(IDAT, all.length)
      if (all.length > take) pending.unshift(all.subarray(take))
      pendingBytes -= take
      const out = chunk('IDAT', all.subarray(0, take))
      await file.write(out)
      written += out.length
    }
  }
  await file.write(head)
  written += head.length
  const BLOCK = 1 << 18, input: Uint8Array[] = []
  async function feed(final: boolean) {
    let size = input.reduce((n, b) => n + b.length, 0)
    while (size >= BLOCK || final && size) {
      const all = input.length > 1 ? Buffer.concat(input.splice(0)) : Buffer.from(input.shift()!)
      const take = Math.min(BLOCK, all.length)
      if (all.length > take) input.unshift(all.subarray(take))
      size -= take
      if (!deflate.write(all.subarray(0, take))) await new Promise<void>(resolve => deflate.once('drain', resolve))
      await flushChunks()
    }
  }
  async function abort() {
    if (closed) return
    closed = true
    deflate.destroy()
    await file.close()
  }
  return {
    abort,
    async write(rows) {
      if (closed) throw Error('PNG writer is closed')
      if (failure) throw failure
      const stride = width*channels
      if (rows.length % stride) throw RangeError('Partial PNG row')
      rowsIn += rows.length/stride
      if (rowsIn > height) throw RangeError('Too many PNG rows')
      // zlib's output depends on how input is split, so feed it fixed blocks whatever the caller's band size.
      input.push(filterRows(rows, width, channels))
      await feed(false)
      await flushChunks()
    },
    async end() {
      if (rowsIn !== height) { await abort(); throw RangeError('PNG ended after ' + rowsIn + ' of ' + height + ' rows') }
      await feed(true)
      await new Promise<void>((resolve, reject) => { deflate.once('end', resolve); deflate.once('error', reject); deflate.end() })
      if (failure) throw failure
      await flushChunks(true)
      const tail = chunk('IEND', new Uint8Array(0))
      await file.write(tail)
      written += tail.length
      closed = true
      await file.close()
      return {bytes: written}
    },
  }
}

/** Whole-image PNG with metadata in memory, as one IDAT chunk. */
export function pngWithMetadata(width: number, height: number, pixels: Uint8Array | Uint8ClampedArray, channels: 3 | 4, meta: PngMetadata = {}) {
  if (pixels.length !== width*height*channels) throw RangeError('Invalid PNG pixel length')
  const data = deflateSync(filterRows(pixels instanceof Uint8Array ? pixels : new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length), width, channels), {level: 6})
  return Buffer.concat([pngHead(width, height, channels, meta), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))])
}
