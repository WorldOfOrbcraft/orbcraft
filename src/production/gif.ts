import {open, unlink, type FileHandle} from 'node:fs/promises'

const colourLimit = 256
const binsPerChannel = 32
const binCount = binsPerChannel ** 3
const channelShifts = [10, 5, 0]

interface ColourBox {
  start: number
  end: number
  rgb: number[]
  gain: number
  shift: number
  cut: number
}

// Work with the means of occupied 5-bit RGB bins. Splits of the bin space use
// the actual channel sums, preserving representative colours off the grid.
class GifPalette {
  private counts = new Uint32Array(binCount)
  private red = new Float64Array(binCount)
  private green = new Float64Array(binCount)
  private blue = new Float64Array(binCount)
  private bins = new Uint16Array(binCount)
  private lookup = new Uint8Array(binCount)
  private marginals = new Float64Array(3 * binsPerChannel * 4)

  index(rgba: Uint8Array, indices: Uint8Array, palette: Uint8Array) {
    const exact = new Map<number, number>()
    let previous = -1
    let index = 0
    for (let at = 0, pixel = 0; at < rgba.length; at += 4, pixel++) {
      const rgb = rgba[at] << 16 | rgba[at + 1] << 8 | rgba[at + 2]
      if (rgba[at + 3] !== 255) throw new RangeError('GIF requires opaque RGBA pixels')
      if (rgb !== previous) {
        previous = rgb
        const existing = exact.get(rgb)
        if (existing === undefined) {
          if (exact.size === colourLimit) return this.quantize(rgba, indices, palette)
          index = exact.size
          exact.set(rgb, index)
          palette.set(rgba.subarray(at, at + 3), index * 3)
        } else {
          index = existing
        }
      }
      indices[pixel] = index
    }
    return exact.size
  }

  private quantize(rgba: Uint8Array, indices: Uint8Array, palette: Uint8Array) {
    const {counts, red, green, blue, bins, lookup} = this
    counts.fill(0)
    let occupied = 0
    for (let at = 0; at < rgba.length; at += 4) {
      const r = rgba[at], g = rgba[at + 1], b = rgba[at + 2]
      if (rgba[at + 3] !== 255) throw new RangeError('GIF requires opaque RGBA pixels')
      const bin = (r >> 3) << 10 | (g >> 3) << 5 | b >> 3
      if (counts[bin]++ === 0) {
        bins[occupied++] = bin
        red[bin] = r
        green[bin] = g
        blue[bin] = b
      } else {
        red[bin] += r
        green[bin] += g
        blue[bin] += b
      }
    }

    const boxes = [this.box(0, occupied)]
    while (boxes.length < colourLimit) {
      let best = 0
      for (let i = 1; i < boxes.length; i++) {
        if (boxes[i].gain > boxes[best].gain) best = i
      }
      const {start, end, gain, shift, cut} = boxes[best]
      if (gain === 0) break
      let middle = start
      for (let i = start; i < end; i++) {
        const bin = bins[i]
        if (((bin >> shift) & 31) < cut) {
          bins[i] = bins[middle]
          bins[middle++] = bin
        }
      }
      boxes[best] = this.box(start, middle)
      boxes.push(this.box(middle, end))
    }

    for (let i = 0; i < boxes.length; i++) {
      const {start, end, rgb} = boxes[i]
      palette.set(rgb, i * 3)
      for (let bin = start; bin < end; bin++) lookup[bins[bin]] = i
    }
    for (let at = 0, pixel = 0; at < rgba.length; at += 4, pixel++) {
      indices[pixel] = lookup[(rgba[at] >> 3) << 10 | (rgba[at + 1] >> 3) << 5 | rgba[at + 2] >> 3]
    }
    return boxes.length
  }

  private box(start: number, end: number): ColourBox {
    const {counts, red, green, blue, bins, marginals} = this
    if (end === start + 1) {
      const bin = bins[start], n = counts[bin]
      return {start, end, rgb: [red[bin], green[bin], blue[bin]].map(sum => Math.round(sum / n)), gain: 0, shift: 0, cut: 0}
    }

    marginals.fill(0)
    let n = 0, r = 0, g = 0, b = 0
    for (let i = start; i < end; i++) {
      const bin = bins[i]
      n += counts[bin]
      r += red[bin]
      g += green[bin]
      b += blue[bin]
      for (let axis = 0; axis < channelShifts.length; axis++) {
        const bucket = (axis * binsPerChannel + ((bin >> channelShifts[axis]) & 31)) * 4
        marginals[bucket] += counts[bin]
        marginals[bucket + 1] += red[bin]
        marginals[bucket + 2] += green[bin]
        marginals[bucket + 3] += blue[bin]
      }
    }

    let gain = 0, shift = 0, cut = 0
    for (let axis = 0; axis < channelShifts.length; axis++) {
      let left = 0, lr = 0, lg = 0, lb = 0
      for (let boundary = 1; boundary < binsPerChannel; boundary++) {
        const bucket = (axis * binsPerChannel + boundary - 1) * 4
        if (marginals[bucket] === 0) continue
        left += marginals[bucket]
        lr += marginals[bucket + 1]
        lg += marginals[bucket + 2]
        lb += marginals[bucket + 3]
        if (left === n) break
        // Reduction in squared RGB error equals the weighted distance between the child means.
        const dr = lr - r * left / n, dg = lg - g * left / n, db = lb - b * left / n
        const reduction = (dr * dr + dg * dg + db * db) * n / (left * (n - left))
        if (reduction > gain) {
          gain = reduction
          shift = channelShifts[axis]
          cut = boundary
        }
      }
    }
    return {start, end, rgb: [r, g, b].map(sum => Math.round(sum / n)), gain, shift, cut}
  }
}

class GifLzw {
  *encode(indices: Uint8Array, minBits: number) {
    const {keys, codes, blocks} = this
    const clear = 1 << minBits, end = clear + 1, limit = 4096
    const mask = codes.length - 1
    codes.fill(0)
    let bits = minBits + 1, next = end + 1
    let buffer = clear, bufferedBits = bits
    let prefix = indices[0]
    let offset = 1, lengthAt = 0

    for (let i = 1; i < indices.length; i++) {
      const suffix = indices[i], key = prefix << 8 | suffix
      // Mix prefix and suffix before masking to avoid clustering on flat runs.
      let slot = (Math.imul(prefix, 31) ^ Math.imul(suffix, 257)) & mask
      while (codes[slot] && keys[slot] !== key) slot = (slot + 1) & mask
      if (codes[slot]) {
        prefix = codes[slot]
        continue
      }

      buffer |= prefix << bufferedBits
      bufferedBits += bits
      if (next === limit) {
        buffer |= clear << bufferedBits
        bufferedBits += bits
        codes.fill(0)
        bits = minBits + 1
        next = end + 1
      } else {
        // The decoder adds each entry one code later, after reading this prefix.
        if (next === 1 << bits) bits++
        keys[slot] = key
        codes[slot] = next++
      }
      prefix = suffix

      while (bufferedBits >= 8) {
        blocks[offset++] = buffer
        buffer >>>= 8
        bufferedBits -= 8
        if (offset - lengthAt === 256) {
          blocks[lengthAt] = 255
          if (offset === blocks.length) {
            yield blocks
            offset = 0
          }
          lengthAt = offset++
        }
      }
    }

    buffer |= prefix << bufferedBits
    bufferedBits += bits
    if (next === 1 << bits && bits < 12) bits++
    buffer |= end << bufferedBits
    bufferedBits += bits
    while (bufferedBits > 0) {
      blocks[offset++] = buffer
      buffer >>>= 8
      bufferedBits -= 8
      if (offset - lengthAt === 256) {
        blocks[lengthAt] = 255
        if (offset === blocks.length) {
          yield blocks
          offset = 0
        }
        lengthAt = offset++
      }
    }
    blocks[lengthAt] = offset - lengthAt - 1
    if (lengthAt + 1 < offset) blocks[offset++] = 0
    yield blocks.subarray(0, offset)
  }

  // A fixed, at most half-full hash table for (prefix code, suffix index).
  private keys = new Uint32Array(8192)
  private codes = new Uint16Array(8192)
  private blocks = new Uint8Array(65536)
}

async function writeChunk(file: FileHandle, bytes: Uint8Array) {
  for (let offset = 0; offset < bytes.length;) {
    const {bytesWritten} = await file.write(bytes, offset, bytes.length - offset)
    if (bytesWritten === 0) throw new Error('GIF write made no progress')
    offset += bytesWritten
  }
}

/** Write a looping GIF89a to a new file. Frames are rendered once in order and may reuse their RGBA buffer. */
export async function writeGif(path: string, width: number, height: number, fps: number, frames: number,
  render: (frame: number) => Uint8Array): Promise<void> {
  if (![width, height].every(value => Number.isInteger(value) && value >= 1 && value <= 65535)) {
    throw new RangeError('Invalid GIF dimensions')
  }
  if (!Number.isFinite(fps) || fps < 100 / 65535 || fps > 100 || !Number.isSafeInteger(frames) || frames < 1 ||
    !Number.isSafeInteger(Math.round(frames * 100 / fps))) {
    throw new RangeError('Invalid GIF timing')
  }

  const file = await open(path, 'wx')
  try {
    // Logical screen with per-frame local colour tables, followed by the infinite loop extension.
    const header = Buffer.from('GIF89a\0\0\0\0\x70\0\0\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0', 'latin1')
    header.writeUInt16LE(width, 6)
    header.writeUInt16LE(height, 8)
    await writeChunk(file, header)

    const palette = new GifPalette()
    const lzw = new GifLzw()
    const indices = new Uint8Array(width * height)
    const image = Buffer.alloc(18 + 3 * colourLimit + 1)
    image.set([0x21, 0xf9, 4, 4, 0, 0, 0, 0, 0x2c])
    image.writeUInt16LE(width, 13)
    image.writeUInt16LE(height, 15)
    const colours = image.subarray(18, 18 + 3 * colourLimit)
    let elapsed = 0
    for (let frame = 0; frame < frames; frame++) {
      const rgba = render(frame)
      if (rgba.length !== indices.length * 4) throw new RangeError('Invalid GIF RGBA frame length')
      const count = palette.index(rgba, indices, colours)
      const paletteBits = Math.max(1, Math.ceil(Math.log2(count)))
      const colourEnd = 3 * (1 << paletteBits)
      colours.fill(0, count * 3, colourEnd)
      // Round cumulative times so frame delays do not accumulate drift.
      const end = Math.round((frame + 1) * 100 / fps)
      image.writeUInt16LE(end - elapsed, 4)
      elapsed = end
      image[17] = 0x80 | (paletteBits - 1)
      const minBits = Math.max(2, paletteBits)
      image[18 + colourEnd] = minBits
      await writeChunk(file, image.subarray(0, 19 + colourEnd))
      for (const block of lzw.encode(indices, minBits)) await writeChunk(file, block)
    }
    await writeChunk(file, Uint8Array.of(0x3b))
    await file.close()
  } catch (error) {
    await file.close().catch(() => undefined)
    await unlink(path).catch(() => undefined)
    throw error
  }
}
