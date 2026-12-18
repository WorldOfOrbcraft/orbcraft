import {createHash} from 'node:crypto'

/** Compare decoded rows even when different zlib implementations choose different encodings. */
export function pixelDigest(pixels: Uint8ClampedArray | Uint8Array | Uint16Array) {
  if (pixels instanceof Uint16Array) {
    const packed = Buffer.allocUnsafe(pixels.byteLength)
    for (let i = 0; i < pixels.length; i++) packed.writeUInt16BE(pixels[i], i * 2)
    return {pixelLayout: 'gray16be-row-major', pixelSha256: createHash('sha256').update(packed).digest('hex')}
  }
  const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  return {pixelLayout: 'rgba8-row-major', pixelSha256: createHash('sha256').update(bytes).digest('hex')}
}
