import {inflateBytes} from './gzip'

/**
 * A dependency-free PNG reader for elevation tiles (ISO/IEC 15948, PNG 1.2), so RGB-encoded DEM tiles decode the
 * same in Node, Bun, workers and browsers without a canvas. Lossless by construction: no colour management and no
 * premultiplied alpha, which a canvas round trip may apply and which corrupts encoded heights.
 *
 * Supported: bit depth 8 for every colour type (grey, RGB, palette, grey+alpha, RGBA) and bit depth 16 for grey,
 * grey+alpha, RGB and RGBA; since 0.50 also bit depths 1, 2 and 4 for grey and palette images (one sample a byte in
 * `samples`, unscaled) and Adam7 interlacing (the seven passes put back in place). Non-interlaced 8- and 16-bit
 * images decode exactly as before.
 */

export class PngError extends Error {
  override readonly name = 'PngError'
}

export interface PngImage {
  readonly width: number
  readonly height: number
  /** 1, 2 and 4 (grey and palette only) since 0.50. */
  readonly bitDepth: 1 | 2 | 4 | 8 | 16
  /** 0 grey, 2 RGB, 3 palette, 4 grey+alpha, 6 RGBA. */
  readonly colorType: 0 | 2 | 3 | 4 | 6
  /** Samples per pixel as stored (1 for palette). */
  readonly channels: number
  /** Row-major samples, `channels` per pixel; 16-bit images give a Uint16Array of host values. */
  readonly samples: Uint8Array | Uint16Array
  readonly palette?: Uint8Array
  /** Palette alpha (tRNS) for colour type 3. */
  readonly paletteAlpha?: Uint8Array
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const CHANNELS: Record<number, number> = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}

/** Whether bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) return false
  return true
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Undo the five PNG row filters in place on the inflated scanlines; returns the unfiltered pixel bytes. */
function unfilter(raw: Uint8Array, width: number, height: number, bytesPerPixel: number, rowBytes: number): Uint8Array {
  if (raw.length < height * (rowBytes + 1)) throw new PngError('PNG image data is truncated')
  const out = new Uint8Array(height * rowBytes)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)], source = y * (rowBytes + 1) + 1, row = y * rowBytes, previous = row - rowBytes
    switch (filter) {
      case 0: out.set(raw.subarray(source, source + rowBytes), row); break
      case 1:
        for (let i = 0; i < rowBytes; i++) out[row + i] = raw[source + i] + (i >= bytesPerPixel ? out[row + i - bytesPerPixel] : 0)
        break
      case 2:
        for (let i = 0; i < rowBytes; i++) out[row + i] = raw[source + i] + (y ? out[previous + i] : 0)
        break
      case 3:
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bytesPerPixel ? out[row + i - bytesPerPixel] : 0, up = y ? out[previous + i] : 0
          out[row + i] = raw[source + i] + ((left + up) >> 1)
        }
        break
      case 4:
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bytesPerPixel ? out[row + i - bytesPerPixel] : 0, up = y ? out[previous + i] : 0
          const corner = y && i >= bytesPerPixel ? out[previous + i - bytesPerPixel] : 0
          out[row + i] = raw[source + i] + paeth(left, up, corner)
        }
        break
      default: throw new PngError(`Unknown PNG filter ${filter} on row ${y}`)
    }
  }
  return out
}

/** Decode a PNG into samples. Throws `PngError` for malformed or unsupported files. */
export async function decodePng(input: ArrayBuffer | Uint8Array): Promise<PngImage> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (!isPng(bytes)) throw new PngError('Not a PNG file')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = 0
  let palette: Uint8Array | undefined, paletteAlpha: Uint8Array | undefined
  const data: Uint8Array[] = []
  let dataLength = 0, ended = false
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset), type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const start = offset + 8, end = start + length
    if (end + 4 > bytes.length) throw new PngError(`PNG chunk ${type} is truncated`)
    const chunk = bytes.subarray(start, end)
    if (type === 'IHDR') {
      if (length !== 13) throw new PngError('Invalid IHDR')
      width = view.getUint32(start); height = view.getUint32(start + 4)
      bitDepth = chunk[8]; colorType = chunk[9]; interlace = chunk[12]
      if (chunk[10] !== 0 || chunk[11] !== 0) throw new PngError('Unknown PNG compression or filter method')
    } else if (type === 'PLTE') palette = chunk.slice()
    else if (type === 'tRNS') paletteAlpha = chunk.slice()
    else if (type === 'IDAT') {data.push(chunk); dataLength += length}
    else if (type === 'IEND') {ended = true; break}
    offset = end + 4
  }
  if (!width || !height) throw new PngError('PNG has no IHDR')
  if (!ended) throw new PngError('PNG has no IEND')
  if (interlace > 1) throw new PngError(`Unknown PNG interlace method ${interlace}`)
  const channels = CHANNELS[colorType]
  const low = (bitDepth === 1 || bitDepth === 2 || bitDepth === 4) && (colorType === 0 || colorType === 3)
  if (!channels || !(bitDepth === 8 || low || (bitDepth === 16 && colorType !== 3))) throw new PngError(`Unsupported PNG colour type ${colorType} at bit depth ${bitDepth}`)
  if (colorType === 3 && !palette) throw new PngError('Palette PNG has no PLTE')
  const compressed = new Uint8Array(dataLength)
  let at = 0
  for (const part of data) {compressed.set(part, at); at += part.length}
  const raw = await inflateBytes(compressed, 'deflate')
  const result = (samples: Uint8Array | Uint16Array): PngImage =>
    ({width, height, bitDepth: bitDepth as PngImage['bitDepth'], colorType: colorType as PngImage['colorType'], channels, samples, palette, paletteAlpha})
  if (interlace || low) return result(decodeSamples(raw, width, height, channels, bitDepth, interlace === 1))
  const bytesPerSample = bitDepth / 8, bytesPerPixel = channels * bytesPerSample, rowBytes = width * bytesPerPixel
  const pixels = unfilter(raw, width, height, bytesPerPixel, rowBytes)
  let samples: Uint8Array | Uint16Array = pixels
  if (bitDepth === 16) {
    const wide = new Uint16Array(pixels.length / 2)
    for (let i = 0; i < wide.length; i++) wide[i] = pixels[2 * i] << 8 | pixels[2 * i + 1]
    samples = wide
  }
  return result(samples)
}

/** Adam7 passes: first column, first row, column step, row step (PNG 1.2, section 8.2). */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const

/**
 * Samples of an interlaced or sub-byte image (0.50): each pass (or the whole image) unfiltered on its own, its
 * packed samples spread to one a byte (or one a 16-bit value), and put at its pixels' places.
 */
function decodeSamples(raw: Uint8Array, width: number, height: number, channels: number, bitDepth: number, interlaced: boolean): Uint8Array | Uint16Array {
  const bitsPerPixel = channels * bitDepth, filterBytes = Math.max(1, bitsPerPixel >> 3)
  const out = bitDepth === 16 ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels)
  const passes = interlaced ? ADAM7 : [[0, 0, 1, 1]] as const
  let offset = 0
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.ceil((width - x0) / dx), h = Math.ceil((height - y0) / dy)
    if (w <= 0 || h <= 0) continue // an empty pass has no scanlines and no filter bytes
    const rowBytes = Math.ceil(w * bitsPerPixel / 8), length = h * (rowBytes + 1)
    if (offset + length > raw.length) throw new PngError('PNG image data is truncated')
    const pixels = unfilter(raw.subarray(offset, offset + length), w, h, filterBytes, rowBytes)
    offset += length
    for (let y = 0; y < h; y++) {
      const row = y * rowBytes, target = ((y0 + y * dy) * width + x0) * channels
      for (let x = 0; x < w; x++) {
        const at = target + x * dx * channels
        for (let c = 0; c < channels; c++) {
          const sample = x * channels + c
          if (bitDepth === 16) out[at + c] = pixels[row + 2 * sample] << 8 | pixels[row + 2 * sample + 1]
          else if (bitDepth === 8) out[at + c] = pixels[row + sample]
          else {
            const bit = sample * bitDepth
            out[at + c] = pixels[row + (bit >> 3)] >> (8 - bitDepth - (bit & 7)) & (1 << bitDepth) - 1
          }
        }
      }
    }
  }
  return out
}

/** RGBA bytes of a decoded PNG (16-bit samples keep their high byte; palettes are expanded). */
export function pngToRgba(image: PngImage): Uint8ClampedArray {
  const {width, height, channels, colorType, samples} = image
  const count = width * height, out = new Uint8ClampedArray(count * 4)
  const shift = image.bitDepth === 16 ? 8 : 0
  // A 1-, 2- or 4-bit grey sample scales to 0..255 (PNG 1.2, 13.12: multiply by 255 / (2^depth − 1)).
  const greyScale = colorType === 0 && image.bitDepth < 8 ? 255 / ((1 << image.bitDepth) - 1) : 1
  for (let p = 0; p < count; p++) {
    const s = p * channels, o = p * 4
    if (colorType === 3) {
      const index = samples[s], palette = image.palette!
      out[o] = palette[index * 3]; out[o + 1] = palette[index * 3 + 1]; out[o + 2] = palette[index * 3 + 2]
      out[o + 3] = image.paletteAlpha && index < image.paletteAlpha.length ? image.paletteAlpha[index] : 255
    } else if (colorType === 0 || colorType === 4) {
      const grey = greyScale === 1 ? samples[s] >> shift : Math.round(samples[s] * greyScale)
      out[o] = out[o + 1] = out[o + 2] = grey
      out[o + 3] = colorType === 4 ? samples[s + 1] >> shift : 255
    } else {
      out[o] = samples[s] >> shift; out[o + 1] = samples[s + 1] >> shift; out[o + 2] = samples[s + 2] >> shift
      out[o + 3] = colorType === 6 ? samples[s + 3] >> shift : 255
    }
  }
  return out
}
