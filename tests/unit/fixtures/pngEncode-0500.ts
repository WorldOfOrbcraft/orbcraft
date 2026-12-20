// A small PNG encoder for the 0.50 decoder tests: any colour type and bit depth, Adam7 or not, and every row filter
// (row r uses filter r mod 5), so the decoder is checked against independent writing. Checked once against Pillow.
import {crc32, deflateSync} from 'node:zlib'

const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const
const CHANNELS: Record<number, number> = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}

export interface EncodeOptions {
  width: number
  height: number
  colorType: 0 | 2 | 3 | 4 | 6
  bitDepth: 1 | 2 | 4 | 8 | 16
  interlace: boolean
  /** Row-major samples, channels per pixel. */
  samples: ArrayLike<number>
  palette?: Uint8Array
  paletteAlpha?: Uint8Array
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Packs and filters the rows of one (sub)image. */
function scanlines(get: (x: number, y: number, c: number) => number, w: number, h: number, channels: number, bitDepth: number): Uint8Array {
  const bitsPerPixel = channels * bitDepth, bpp = Math.max(1, bitsPerPixel >> 3), rowBytes = Math.ceil(w * bitsPerPixel / 8)
  const out = new Uint8Array(h * (rowBytes + 1))
  let previous = new Uint8Array(rowBytes)
  for (let y = 0; y < h; y++) {
    const row = new Uint8Array(rowBytes)
    for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) {
      const value = get(x, y, c), sample = x * channels + c
      if (bitDepth === 16) { row[2 * sample] = value >> 8; row[2 * sample + 1] = value & 255 }
      else if (bitDepth === 8) row[sample] = value
      else { const bit = sample * bitDepth; row[bit >> 3] |= value << (8 - bitDepth - (bit & 7)) }
    }
    const filter = y % 5, base = y * (rowBytes + 1)
    out[base] = filter
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = previous[i], c = i >= bpp ? previous[i - bpp] : 0
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c)
      out[base + 1 + i] = (row[i] - predicted) & 255
    }
    previous = row
  }
  return out
}

export function encodePng(options: EncodeOptions): Uint8Array {
  const {width, height, colorType, bitDepth, interlace, samples} = options
  const channels = CHANNELS[colorType]
  const header = new Uint8Array(13), view = new DataView(header.buffer)
  view.setUint32(0, width); view.setUint32(4, height)
  header[8] = bitDepth; header[9] = colorType; header[12] = interlace ? 1 : 0
  const parts: Uint8Array[] = []
  const passes = interlace ? ADAM7 : [[0, 0, 1, 1]] as const
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.ceil((width - x0) / dx), h = Math.ceil((height - y0) / dy)
    if (w <= 0 || h <= 0) continue
    parts.push(scanlines((x, y, c) => samples[((y0 + y * dy) * width + x0 + x * dx) * channels + c], w, h, channels, bitDepth))
  }
  const raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) { raw.set(part, at); at += part.length }
  const chunks = [chunk('IHDR', header)]
  if (options.palette) chunks.push(chunk('PLTE', options.palette))
  if (options.paletteAlpha) chunks.push(chunk('tRNS', options.paletteAlpha))
  const compressed = deflateSync(raw)
  // Two IDAT chunks, as encoders split them.
  const half = compressed.length >> 1
  chunks.push(chunk('IDAT', compressed.subarray(0, half)), chunk('IDAT', compressed.subarray(half)), chunk('IEND', new Uint8Array(0)))
  const out = new Uint8Array(8 + chunks.reduce((n, c) => n + c.length, 0))
  out.set([137, 80, 78, 71, 13, 10, 26, 10])
  at = 8
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}
