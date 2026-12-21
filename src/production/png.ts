import {crc32, deflateSync} from 'node:zlib'

export function pngChunk(tag: string, data: Buffer) {
  const out = Buffer.allocUnsafe(12+data.length)
  out.writeUInt32BE(data.length)
  out.write(tag,4,'ascii')
  data.copy(out,8)
  out.writeUInt32BE(crc32(out.subarray(4,out.length-4)),out.length-4)
  return out
}

export function pngHeader(width: number, height: number, gray = false) {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width)
  head.writeUInt32BE(height,4)
  head[8] = gray ? 16 : 8
  head[9] = gray ? 0 : 6
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',head)])
}

/** PNG RGBA8 or grayscale16, row-major. Use the Sub predictor to preserve smooth gradients. */
export function png(width: number, height: number, pixels: Uint8ClampedArray | Uint16Array) {
  const gray = pixels instanceof Uint16Array
  if (![width,height].every(x => Number.isInteger(x) && x > 0 && x <= 4096) ||
      pixels.length !== width*height*(gray ? 1 : 4)) throw RangeError('Invalid PNG dimensions')
  const stride = gray ? 2 : 4, bytes = width*stride
  const rows = Buffer.allocUnsafe((bytes+1)*height)
  for (let y = 0; y < height; y++) {
    const start = y*(bytes+1)+1
    rows[start-1] = 1
    if (gray) {
      for (let x = 0; x < width; x++) rows.writeUInt16BE(pixels[y*width+x],start+x*2)
    } else rows.set(pixels.subarray(y*bytes,(y+1)*bytes),start)
    for (let i = start+bytes-1; i >= start+stride; i--) rows[i] -= rows[i-stride]
  }
  return Buffer.concat([pngHeader(width,height,gray),pngChunk('IDAT',deflateSync(rows,{level:4})),pngChunk('IEND',Buffer.alloc(0))])
}
