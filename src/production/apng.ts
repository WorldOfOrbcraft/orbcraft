import {constants} from 'node:buffer'
import {open, unlink} from 'node:fs/promises'
import {deflateSync} from 'node:zlib'
import {pngChunk, pngHeader} from './png'

const maxPngInteger = 0x7fff_ffff
const maxDelay = 0xffff
const chunkSize = 1 << 20

export interface Rectangle {x: number; y: number; width: number; height: number}

function changedBounds(current: Buffer, previous: Buffer, width: number, height: number): Rectangle | undefined {
  const stride = width * 4
  let left = width, right = -1, top = height, bottom = -1
  for (let y = 0; y < height; y++) {
    const start = y * stride, end = start + stride
    if (current.compare(previous, start, end, start, end) === 0) continue
    top = Math.min(top, y)
    bottom = y
    for (let x = 0; x < left; x++) {
      const at = start + x * 4
      if (current.readUInt32LE(at) === previous.readUInt32LE(at)) continue
      left = x
      break
    }
    for (let x = width - 1; x > right; x--) {
      const at = start + x * 4
      if (current.readUInt32LE(at) === previous.readUInt32LE(at)) continue
      right = x
      break
    }
  }
  if (bottom < 0) return undefined
  return {x: left, y: top, width: right - left + 1, height: bottom - top + 1}
}

function compressFrame(pixels: Buffer, width: number, rect: Rectangle) {
  const bytes = rect.width * 4
  const rows = Buffer.allocUnsafe((bytes + 1) * rect.height)
  for (let y = 0; y < rect.height; y++) {
    const start = ((rect.y + y) * width + rect.x) * 4
    const row = y * (bytes + 1)
    rows[row] = 1 // Sub, with a fresh predictor at the left edge of each cropped scanline.
    pixels.copy(rows, row + 1, start, start + 4)
    for (let i = 4; i < bytes; i++) rows[row + 1 + i] = pixels[start + i] - pixels[start + i - 4]
  }
  return deflateSync(rows, {level: 4})
}

/** Write a looping RGBA8 animation. The renderer may reuse its pixel buffer between calls. */
export async function writeApng(path: string, width: number, height: number, fps: number, frames: number,
  render: (frame: number) => Uint8Array,
  // Optional trusted renderer contract: all pixels outside this region remain unchanged.
  dirty?: () => Rectangle | undefined): Promise<void> {
  if (![width, height].every(value => Number.isInteger(value) && value > 0 && value <= maxPngInteger) ||
      (width * 4 + 1) * height > Math.min(constants.MAX_LENGTH, Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Invalid APNG dimensions')
  }
  if (!Number.isInteger(frames) || frames < 1 || 2 * (frames - 1) > maxPngInteger) {
    throw new RangeError('Invalid APNG frame count')
  }
  if (!Number.isFinite(fps) || fps < 1 / maxDelay || fps > maxDelay) throw new RangeError('Invalid APNG frame rate')
  const delayDen = Number.isInteger(fps) ? fps : Math.min(maxDelay, Math.floor(fps * maxDelay))
  const delayNum = Math.round(delayDen / fps)

  const file = await open(path, 'wx')
  try {
    const animation = Buffer.alloc(8) // A play count of zero loops indefinitely.
    animation.writeUInt32BE(frames)
    await file.writeFile(Buffer.concat([pngHeader(width, height), pngChunk('acTL', animation)]))

    const pixelBytes = width * height * 4
    const previous = frames > 1 && !dirty ? Buffer.allocUnsafe(pixelBytes) : undefined
    let sequence = 0
    function nextSequence() {
      if (sequence > maxPngInteger) throw new RangeError('APNG sequence number overflow')
      return sequence++
    }
    for (let frame = 0; frame < frames; frame++) {
      const rgba = render(frame)
      if (rgba.byteLength !== pixelBytes) throw new RangeError(`Invalid APNG pixel length for frame ${frame}`)
      const pixels = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength)
      const changed = frame===0 ? {x:0,y:0,width,height} :
        dirty ? dirty() : changedBounds(pixels,previous!,width,height)
      // A repeated frame still needs its own delay. Replacing one pixel with itself preserves all four channels.
      const rect = changed ?? {x: 0, y: 0, width: 1, height: 1}
      const compressed = compressFrame(pixels, width, rect)
      if (changed && previous && frame + 1 < frames) pixels.copy(previous)

      const control = Buffer.alloc(26) // Dispose NONE and blend SOURCE, so alpha changes replace the previous pixels.
      control.writeUInt32BE(nextSequence())
      control.writeUInt32BE(rect.width, 4)
      control.writeUInt32BE(rect.height, 8)
      control.writeUInt32BE(rect.x, 12)
      control.writeUInt32BE(rect.y, 16)
      control.writeUInt16BE(delayNum, 20)
      control.writeUInt16BE(delayDen, 22)
      await file.writeFile(pngChunk('fcTL', control))
      for (let offset = 0; offset < compressed.length; offset += chunkSize) {
        const part = compressed.subarray(offset, offset + chunkSize)
        if (frame === 0) {
          await file.writeFile(pngChunk('IDAT', part))
        } else {
          const payload = Buffer.allocUnsafe(4 + part.length)
          payload.writeUInt32BE(nextSequence())
          part.copy(payload, 4)
          await file.writeFile(pngChunk('fdAT', payload))
        }
      }
    }
    await file.writeFile(pngChunk('IEND', Buffer.alloc(0)))
    await file.close()
  } catch (error) {
    await file.close().catch(() => undefined)
    await unlink(path).catch(() => undefined)
    throw error
  }
}
