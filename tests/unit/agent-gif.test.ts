import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {writeGif} from '../../src/production/gif'

async function withGif(run: (path: string) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'orbcraft-gif-'))
  try {
    await run(join(folder, 'scene.gif'))
  } finally {
    await rm(folder, {recursive: true, force: true})
  }
}

function decodeLzw(bytes: Buffer, minBits: number, pixelCount: number) {
  const clear = 1 << minBits, stop = clear + 1
  const table = Array.from({length: clear}, (_, i) => Uint8Array.of(i))
  const out = new Uint8Array(pixelCount)
  let offset = 0, bit = 0, width = minBits + 1, next = stop + 1, clears = 0
  let previous: Uint8Array | undefined
  const extend = (entry: Uint8Array, suffix: number) => Uint8Array.from([...entry, suffix])
  while (bit + width <= bytes.length * 8) {
    let code = 0
    for (let shift = 0; shift < width; shift++, bit++) code |= (bytes[bit >> 3] >> (bit & 7) & 1) << shift
    if (code === stop) {
      expect(offset).toBe(pixelCount)
      return {out, clears}
    }
    if (code === clear) {
      width = minBits + 1
      next = stop + 1
      previous = undefined
      clears++
      continue
    }
    if (!clears || code > next || (code === next && !previous)) throw new Error('Invalid GIF LZW code')
    const entry = code === next ? extend(previous!, previous![0]) : table[code]
    out.set(entry, offset)
    offset += entry.length
    if (previous && next < 4096) {
      table[next++] = extend(previous, entry[0])
      if (next === 1 << width && width < 12) width++
    }
    previous = entry
  }
  throw new Error('Missing GIF LZW end code')
}

function decode(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 6)).toBe('GIF89a')
  const width = bytes.readUInt16LE(6), height = bytes.readUInt16LE(8)
  expect(bytes[10] & 128).toBe(0)
  expect(bytes.toString('ascii', 16, 27)).toBe('NETSCAPE2.0')
  expect([...bytes.subarray(27, 32)]).toEqual([3, 1, 0, 0, 0])
  let at = 32
  const frames = []
  while (bytes[at] !== 0x3b) {
    expect([...bytes.subarray(at, at + 4)]).toEqual([0x21, 0xf9, 4, 4])
    const delay = bytes.readUInt16LE(at + 4)
    at += 8
    expect(bytes[at]).toBe(0x2c)
    expect(bytes.readUInt32LE(at + 1)).toBe(0)
    expect(bytes.readUInt16LE(at + 5)).toBe(width)
    expect(bytes.readUInt16LE(at + 7)).toBe(height)
    const flags = bytes[at + 9]
    expect(flags & 0xf8).toBe(128)
    const tableSize = 2 << (flags & 7)
    const palette = bytes.subarray(at + 10, at + 10 + 3 * tableSize)
    at += 10 + palette.length
    const minBits = bytes[at++]
    const blocks = []
    for (let size = bytes[at++]; size; size = bytes[at++]) {
      blocks.push(bytes.subarray(at, at + size))
      at += size
    }
    const {out, clears} = decodeLzw(Buffer.concat(blocks), minBits, width * height)
    const rgba = new Uint8Array(out.length * 4)
    for (let i = 0; i < out.length; i++) {
      const colour = out[i] * 3
      rgba.set([palette[colour], palette[colour + 1], palette[colour + 2], 255], i * 4)
    }
    frames.push({delay, rgba, tableSize, clears})
  }
  expect(at + 1).toBe(bytes.length)
  return {width, height, frames}
}

test('GIF preserves exact RGB, frame order and fractional-centisecond timing', () => withGif(async path => {
  const pixels = new Uint8Array(4 * 7 * 5)
  const expected: Uint8Array<ArrayBuffer>[] = []
  const order: number[] = []
  await writeGif(path, 7, 5, 24, 24, frame => {
    order.push(frame)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels.set(i % 12 ? [3, 17, frame, 255] : [221, frame, 6, 255], i)
    }
    expected.push(pixels.slice())
    return pixels
  })
  const bytes = await readFile(path)
  const decoded = decode(bytes)
  expect({width: decoded.width, height: decoded.height}).toEqual({width: 7, height: 5})
  expect(order).toEqual(Array.from({length: 24}, (_, i) => i))
  expect(decoded.frames.map(frame => frame.rgba)).toEqual(expected)
  expect(decoded.frames.map(frame => frame.tableSize)).toEqual(new Array(24).fill(2))
  expect(decoded.frames.map(frame => frame.delay)).toEqual(Array.from({length: 24}, (_, i) =>
    Math.round((i + 1) * 100 / 24) - Math.round(i * 100 / 24)))
  await expect(writeGif(path, 7, 5, 24, 1, () => { throw new Error('Unexpected render') })).rejects.toMatchObject({code: 'EEXIST'})
  expect(await readFile(path)).toEqual(bytes)
}))

test('GIF LZW resets full dictionaries and streams across 64 KiB output boundaries', () => withGif(async path => {
  const pixels = new Uint8Array(256 * 256 * 4)
  let seed = 701
  for (let i = 0; i < pixels.length; i += 4) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    pixels.set([seed & 255, 39, 120, 255], i)
  }
  await writeGif(path, 256, 256, 1, 1, () => pixels)
  const bytes = await readFile(path)
  const [frame] = decode(bytes).frames
  expect(bytes.length).toBeGreaterThan(65536)
  expect(frame.clears).toBeGreaterThan(1)
  expect(frame.rgba).toEqual(pixels)
}))

test('GIF LZW compresses flat frames with an exact two-entry palette', () => withGif(async path => {
  const pixels = new Uint8Array(100 * 100 * 4).fill(255)
  await writeGif(path, 100, 100, 60, 1, () => pixels)
  const bytes = await readFile(path)
  const [frame] = decode(bytes).frames
  expect(bytes.length).toBeLessThan(250)
  expect(frame.delay).toBe(2)
  expect(frame.tableSize).toBe(2)
  expect(frame.rgba).toEqual(pixels)
}))

test('GIF removes an incomplete file so a failed render can be retried', () => withGif(async path => {
  const opaque = Uint8Array.of(10, 20, 30, 255)
  await expect(writeGif(path, 1, 1, 24, 2, frame => frame === 0 ? opaque : Uint8Array.of(10, 20, 30, 0)))
    .rejects.toThrow('requires opaque RGBA')
  await expect(readFile(path)).rejects.toMatchObject({code: 'ENOENT'})
  await writeGif(path, 1, 1, 24, 1, () => opaque)
  expect(decode(await readFile(path)).frames[0].rgba).toEqual(opaque)
}))

function shadedFrame(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x - width / 2) / (height * 0.46), v = (y - height / 2) / (height * 0.46)
      const z2 = 1 - u * u - v * v
      const light = z2 > 0 ? Math.max(0.05, 0.4 * u - 0.3 * v + 0.8 * Math.sqrt(z2)) : 0
      const band = Math.sin(22 * v + 4 * u * u)
      rgba.set(z2 > 0 ? [40 + 200 * light, 28 + (150 + 35 * band) * light, 12 + (110 + 50 * band) * light, 255] :
        [6, 12, 25, 255], (y * width + x) * 4)
    }
  }
  return rgba
}

function squaredError(original: Uint8Array, decoded: Uint8Array) {
  expect(decoded.length).toBe(original.length)
  return original.reduce((sum, value, i) => sum + (value - decoded[i]) ** 2, 0)
}

test('GIF quantizes shaded RGB with low error and preserves a flat dark background', () => withGif(async path => {
  const width = 173, height = 129
  const pixels = shadedFrame(width, height)
  await writeGif(path, width, height, 30, 1, () => pixels)
  const [frame] = decode(await readFile(path)).frames
  expect(frame.tableSize).toBe(256)
  expect(frame.rgba.subarray(0, 4)).toEqual(pixels.subarray(0, 4))
  expect(squaredError(pixels, frame.rgba) / (width * height * 3)).toBeLessThan(5)
}))

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'}).status === 0
test.skipIf(!hasFfmpeg)('FFmpeg decodes the standalone GIF with less RGB error than its default encoder', () => withGif(async path => {
  const width = 173, height = 129
  const input = shadedFrame(width, height)
  await writeGif(path, width, height, 24, 1, () => input)
  const baseline = path + '.baseline.gif'
  const encoded = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`,
    '-r', '24', '-i', 'pipe:0', '-c:v', 'gif', '-loop', '0', baseline], {input, timeout: 10000})
  expect(encoded.stderr.toString()).toBe('')
  expect(encoded.status).toBe(0)
  const decodeWithFfmpeg = (file: string) => {
    const result = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo',
      '-pix_fmt', 'rgba', 'pipe:1'], {timeout: 10000})
    expect(result.stderr.toString()).toBe('')
    expect(result.status).toBe(0)
    return result.stdout
  }
  const output = decodeWithFfmpeg(path)
  expect(new Uint8Array(output)).toEqual(decode(await readFile(path)).frames[0].rgba)
  expect(squaredError(input, output)).toBeLessThan(squaredError(input, decodeWithFfmpeg(baseline)))
}))
