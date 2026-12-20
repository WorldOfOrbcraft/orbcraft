// Writes the synthetic terrain fixtures of spec.ts with writers of its own, independent of the decoders under test
// (TIFF/BigTIFF with Deflate, LZW and PackBits; PNG; quantized-mesh).  bun tests/fixtures/terrain-formats/generate.ts
import {writeFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import * as spec from './spec'

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url))

// ---------- PNG ----------
const crcTable = Array.from({length: 256}, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}
function filterRow(row: Uint8Array, previous: Uint8Array | null, bpp: number, type: number) {
  const out = new Uint8Array(row.length + 1)
  out[0] = type
  for (let i = 0; i < row.length; i++) {
    const a = i >= bpp ? row[i - bpp] : 0, b = previous ? previous[i] : 0, c = previous && i >= bpp ? previous[i - bpp] : 0
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
    const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type]
    out[i + 1] = (row[i] - predictor) & 0xff
  }
  return out
}
export function png(width: number, height: number, colorType: number, bitDepth: number, pixels: Uint8Array) {
  const channels = {0: 1, 2: 3, 4: 2, 6: 4}[colorType]!, bpp = channels * bitDepth / 8, rowBytes = width * bpp
  const rows: Uint8Array[] = []
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * rowBytes, (y + 1) * rowBytes), previous = y ? pixels.subarray((y - 1) * rowBytes, y * rowBytes) : null
    rows.push(filterRow(row, previous, bpp, y % 5))
  }
  const raw = new Uint8Array(rows.reduce((n, r) => n + r.length, 0))
  let at = 0
  for (const row of rows) {raw.set(row, at); at += row.length}
  const header = new Uint8Array(13), view = new DataView(header.buffer)
  view.setUint32(0, width); view.setUint32(4, height)
  header.set([bitDepth, colorType, 0, 0, 0], 8)
  // Two IDAT chunks, to exercise concatenation.
  const z = deflateSync(raw), half = Math.floor(z.length / 2)
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('IDAT', z.subarray(0, half)), chunk('IDAT', z.subarray(half)), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  at = 0
  for (const part of parts) {out.set(part, at); at += part.length}
  return out
}

export function terrarium(h: number) {const v = Math.round((h + 32768) * 256); return [v >> 16 & 255, v >> 8 & 255, v & 255]}
function terrainRgb(h: number) {const v = Math.round((h + 10000) * 10); return [v >> 16 & 255, v >> 8 & 255, v & 255]}

function writePngFixtures() {
writeFileSync(here('terrarium-6x5.png'), png(6, 5, 2, 8, Uint8Array.from(spec.terrariumHeights.flatMap(terrarium))))
writeFileSync(here('terrain-rgb-3x3.png'), png(3, 3, 6, 8, Uint8Array.from(spec.mapboxHeights.flatMap(h => Number.isNaN(h) ? [0, 0, 0, 0] : [...terrainRgb(h), 255]))))
writeFileSync(here('grey16-4x3.png'), png(4, 3, 0, 16, Uint8Array.from(spec.grey16Samples.flatMap(s => [s >> 8, s & 255]))))
}

// ---------- TIFF ----------
interface Tag {tag: number; type: number; values: number[] | string}
export interface Image {
  width: number; height: number; tileWidth?: number; tileHeight?: number; rowsPerStrip?: number
  bits: number; format: 1 | 2 | 3; samples: number; planar: 1 | 2; compression: number; predictor: number
  value(sample: number, x: number, y: number): number
  tags: Tag[]
}
const typeSize: Record<number, number> = {1: 1, 2: 1, 3: 2, 4: 4, 11: 4, 12: 8, 16: 8}

function lzwEncode(input: Uint8Array) {
  const bits: number[] = []
  let width = 9, next = 258
  const dict = new Map<number, number>()
  const put = (code: number) => {for (let b = width - 1; b >= 0; b--) bits.push(code >> b & 1)}
  const grow = () => {next++; if (next === 1 << width && width < 12) width++}
  put(256)
  let w = input[0]
  for (let i = 1; i < input.length; i++) {
    const k = input[i], key = w * 256 + k
    const known = dict.get(key)
    if (known !== undefined) {w = known; continue}
    put(w)
    dict.set(key, next)
    grow()
    if (next >= 4093) {put(256); width = 9; next = 258; dict.clear()}
    w = k
  }
  put(w)
  grow()
  put(257)
  const out = new Uint8Array(Math.ceil(bits.length / 8))
  bits.forEach((bit, i) => {if (bit) out[i >> 3] |= 128 >> (i & 7)})
  return out
}

function packBitsEncode(input: Uint8Array) {
  const out: number[] = []
  let i = 0
  while (i < input.length) {
    let run = 1
    while (i + run < input.length && run < 128 && input[i + run] === input[i]) run++
    if (run >= 3) {out.push((257 - run) & 255, input[i]); i += run; continue}
    let end = i
    while (end < input.length && end - i < 128 && !(end + 2 < input.length && input[end] === input[end + 1] && input[end] === input[end + 2])) end++
    out.push(end - i - 1, ...input.subarray(i, end))
    i = end
  }
  return Uint8Array.from(out)
}

function sampleBytes(values: number[], image: Image, little: boolean) {
  const size = image.bits / 8, out = new Uint8Array(values.length * size), view = new DataView(out.buffer)
  values.forEach((v, i) => {
    const at = i * size
    if (image.format === 3) size === 4 ? view.setFloat32(at, v, little) : view.setFloat64(at, v, little)
    else if (size === 1) view.setUint8(at, v & 255)
    else if (size === 2) image.format === 2 ? view.setInt16(at, v, little) : view.setUint16(at, v, little)
    else image.format === 2 ? view.setInt32(at, v, little) : view.setUint32(at, v, little)
  })
  return out
}

/** Encode one block: samples (row-major, `stride` per pixel) → predictor → bytes → compression. */
function encodeBlock(samples: number[], width: number, rows: number, stride: number, image: Image, little: boolean) {
  const perRow = width * stride
  if (image.predictor === 2) {
    const wrap = (v: number) => image.format === 2 ? (image.bits === 16 ? (v << 16) >> 16 : v | 0) : image.bits === 16 ? v & 0xffff : v >>> 0
    const diff = samples.slice()
    for (let r = 0; r < rows; r++) for (let i = perRow - 1; i >= stride; i--) diff[r * perRow + i] = wrap(samples[r * perRow + i] - samples[r * perRow + i - stride])
    samples = diff
  }
  let bytes: Uint8Array
  if (image.predictor === 3) {
    const size = image.bits / 8
    bytes = new Uint8Array(samples.length * size)
    const le = sampleBytes(samples, image, true)
    const rowBytes = perRow * size
    for (let r = 0; r < rows; r++) {
      const row = new Uint8Array(rowBytes)
      for (let i = 0; i < perRow; i++) for (let b = 0; b < size; b++) row[(size - b - 1) * perRow + i] = le[(r * perRow + i) * size + b]
      for (let i = rowBytes - 1; i >= stride; i--) row[i] = (row[i] - row[i - stride]) & 255
      bytes.set(row, r * rowBytes)
    }
  } else bytes = sampleBytes(samples, image, little)
  if (image.compression === 8) return new Uint8Array(deflateSync(bytes))
  if (image.compression === 5) return lzwEncode(bytes)
  if (image.compression === 32773) return packBitsEncode(bytes)
  return bytes
}

function blocks(image: Image, little: boolean): Uint8Array[] {
  const tiled = image.tileWidth !== undefined
  const bw = tiled ? image.tileWidth! : image.width, bh = tiled ? image.tileHeight! : image.rowsPerStrip!
  const across = Math.ceil(image.width / bw), down = Math.ceil(image.height / bh)
  const out: Uint8Array[] = []
  for (let plane = 0; plane < (image.planar === 2 ? image.samples : 1); plane++) {
    for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
      const rows = tiled ? bh : Math.min(bh, image.height - ty * bh)
      const stride = image.planar === 1 ? image.samples : 1
      const samples: number[] = []
      for (let r = 0; r < rows; r++) for (let c = 0; c < bw; c++) for (let s = 0; s < stride; s++) {
        const x = tx * bw + c, y = ty * bh + r
        samples.push(x < image.width && y < image.height ? image.value(image.planar === 1 ? s : plane, x, y) : 0)
      }
      out.push(encodeBlock(samples, bw, rows, stride, image, little))
    }
  }
  return out
}

export function writeTiff(images: Image[], little: boolean, big: boolean): Uint8Array {
  const encoded = images.map(image => blocks(image, little))
  const entryBytes = big ? 20 : 12, countBytes = big ? 8 : 2, pointerBytes = big ? 8 : 4, inlineBytes = big ? 8 : 4
  const offsetType = big ? 16 : 4
  const allTags = images.map((image, i) => {
    const tiled = image.tileWidth !== undefined
    const tags: Tag[] = [
      {tag: 256, type: 4, values: [image.width]}, {tag: 257, type: 4, values: [image.height]},
      {tag: 258, type: 3, values: Array(image.samples).fill(image.bits)}, {tag: 259, type: 3, values: [image.compression]},
      {tag: 262, type: 3, values: [1]}, {tag: 277, type: 3, values: [image.samples]}, {tag: 284, type: 3, values: [image.planar]},
      {tag: 339, type: 3, values: Array(image.samples).fill(image.format)},
      ...(image.predictor !== 1 ? [{tag: 317, type: 3, values: [image.predictor]}] : []),
      ...(tiled ? [{tag: 322, type: 3, values: [image.tileWidth!]}, {tag: 323, type: 3, values: [image.tileHeight!]},
        {tag: 324, type: offsetType, values: encoded[i].map(() => 0)}, {tag: 325, type: 4, values: encoded[i].map(b => b.length)}]
        : [{tag: 273, type: offsetType, values: encoded[i].map(() => 0)}, {tag: 278, type: 3, values: [image.rowsPerStrip!]}, {tag: 279, type: 4, values: encoded[i].map(b => b.length)}]),
      ...image.tags,
    ]
    return tags.sort((a, b) => a.tag - b.tag)
  })
  const valueBytes = (tag: Tag) => typeof tag.values === 'string' ? tag.values.length + 1 : tag.values.length * typeSize[tag.type]
  // Layout: header, then each IFD followed by its out-of-line values, then the image blocks.
  let at = big ? 16 : 8
  const ifdAt: number[] = [], dataAt: number[][] = []
  for (const tags of allTags) {
    ifdAt.push(at)
    at += countBytes + tags.length * entryBytes + pointerBytes
    const places: number[] = []
    for (const tag of tags) {
      const size = valueBytes(tag)
      if (size > inlineBytes) {at += at % 2; places.push(at); at += size} else places.push(-1)
    }
    dataAt.push(places)
  }
  const blockAt = encoded.map(list => list.map(block => {const where = at; at += block.length; return where}))
  allTags.forEach((tags, i) => {for (const tag of tags) if (tag.tag === 324 || tag.tag === 273) tag.values = blockAt[i]})
  const out = new Uint8Array(at), view = new DataView(out.buffer)
  out.set(new TextEncoder().encode(little ? 'II' : 'MM'))
  if (big) {view.setUint16(2, 43, little); view.setUint16(4, 8, little); view.setBigUint64(8, BigInt(ifdAt[0]), little)}
  else {view.setUint16(2, 42, little); view.setUint32(4, ifdAt[0], little)}
  const writeValues = (offset: number, tag: Tag) => {
    if (typeof tag.values === 'string') {out.set(new TextEncoder().encode(tag.values), offset); return}
    tag.values.forEach((v, k) => {
      const p = offset + k * typeSize[tag.type]
      switch (tag.type) {
        case 1: case 2: view.setUint8(p, v); break
        case 3: view.setUint16(p, v, little); break
        case 4: view.setUint32(p, v, little); break
        case 11: view.setFloat32(p, v, little); break
        case 12: view.setFloat64(p, v, little); break
        case 16: view.setBigUint64(p, BigInt(v), little); break
      }
    })
  }
  allTags.forEach((tags, i) => {
    let p = ifdAt[i]
    if (big) view.setBigUint64(p, BigInt(tags.length), little); else view.setUint16(p, tags.length, little)
    p += countBytes
    tags.forEach((tag, k) => {
      const count = typeof tag.values === 'string' ? tag.values.length + 1 : tag.values.length
      view.setUint16(p, tag.tag, little); view.setUint16(p + 2, tag.type, little)
      if (big) view.setBigUint64(p + 4, BigInt(count), little); else view.setUint32(p + 4, count, little)
      const valueAt = p + (big ? 12 : 8)
      if (dataAt[i][k] < 0) writeValues(valueAt, tag)
      else {
        if (big) view.setBigUint64(valueAt, BigInt(dataAt[i][k]), little); else view.setUint32(valueAt, dataAt[i][k], little)
        writeValues(dataAt[i][k], tag)
      }
      p += entryBytes
    })
    const next = i + 1 < ifdAt.length ? ifdAt[i + 1] : 0
    if (big) view.setBigUint64(p, BigInt(next), little); else view.setUint32(p, next, little)
  })
  encoded.forEach((list, i) => list.forEach((block, k) => out.set(block, blockAt[i][k])))
  return out
}

export const geoKeys = (keys: [number, number][]) => ({tag: 34735, type: 3, values: [1, 1, 0, keys.length, ...keys.flatMap(([k, v]) => [k, 0, 1, v])]})

function writeTiffFixtures() {
// COG A: little-endian, tiled 16 × 16, Deflate + horizontal predictor, an overview, feet, nodata.
const a = spec.cogA
writeFileSync(here('cog-int16-deflate.tif'), writeTiff([
  {width: a.width, height: a.height, tileWidth: 16, tileHeight: 16, bits: 16, format: 2, samples: 1, planar: 1, compression: 8, predictor: 2,
    value: (_, x, y) => a.value(x, y), tags: [
      {tag: 33550, type: 12, values: [a.step, a.step, 0]}, {tag: 33922, type: 12, values: [0, 0, 0, a.west, a.north, 0]},
      geoKeys([[1024, 2], [1025, 1], [2048, 4326], [4099, 9002]]), {tag: 42113, type: 2, values: String(a.nodata)},
    ]},
  {width: a.width / 2, height: a.height / 2, tileWidth: 16, tileHeight: 16, bits: 16, format: 2, samples: 1, planar: 1, compression: 8, predictor: 2,
    value: (_, x, y) => spec.cogAOverview(x, y), tags: [{tag: 254, type: 4, values: [1]}, {tag: 42113, type: 2, values: String(a.nodata)}]},
], true, false))

// COG B: big-endian, strips, LZW + floating-point predictor, ModelTransformation, PixelIsPoint, GDAL scale/offset/unit.
const b = spec.cogB
const metadata = `<GDALMetadata><Item name="SCALE" sample="0" role="scale">${b.scale}</Item><Item name="OFFSET" sample="0" role="offset">${b.offset}</Item><Item name="UNITTYPE" sample="0" role="unittype">metre</Item></GDALMetadata>`
writeFileSync(here('cog-float32-lzw-be.tif'), writeTiff([
  {width: b.width, height: b.height, rowsPerStrip: b.rowsPerStrip, bits: 32, format: 3, samples: 1, planar: 1, compression: 5, predictor: 3,
    value: (_, x, y) => b.value(x, y), tags: [
      {tag: 34264, type: 12, values: [0.25, 0, 0, -30, 0, -0.25, 0, 5, 0, 0, 0, 0, 0, 0, 0, 1]},
      geoKeys([[1024, 2], [1025, 2], [2048, 4326]]), {tag: 42112, type: 2, values: metadata},
    ]},
], false, false))

// COG C: BigTIFF, Uint16, two planar samples, PackBits, 8 × 8 tiles.
const c = spec.cogC
writeFileSync(here('bigtiff-uint16-packbits.tif'), writeTiff([
  {width: c.width, height: c.height, tileWidth: c.tile, tileHeight: c.tile, bits: 16, format: 1, samples: 2, planar: 2, compression: 32773, predictor: 1,
    value: c.value, tags: [{tag: 33550, type: 12, values: [1, 1, 0]}, {tag: 33922, type: 12, values: [0, 0, 0, 100, 50, 0]}]},
], true, true))

}

// ---------- quantized-mesh ----------
function writeMeshFixture() {
  const grid = [0, 16383, 32767]
  const cells: number[][] = []
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const v00 = j * 3 + i, v10 = v00 + 1, v01 = v00 + 3, v11 = v01 + 1
    cells.push([v00, v10, v11], [v00, v11, v01])
  }
  // Renumber vertices in order of first use (high-water mark coding).
  const order: number[] = [], number = new Map<number, number>()
  for (const tri of cells) for (const v of tri) if (!number.has(v)) {number.set(v, order.length); order.push(v)}
  const u = order.map(v => grid[v % 3]), vv = order.map(v => grid[Math.floor(v / 3)]), h = order.map(v => spec.meshGridHeights[v])
  const indices = cells.flat().map(v => number.get(v)!)
  const edge = (test: (i: number) => boolean) => order.map((_, i) => i).filter(test)
  const edges = [edge(i => u[i] === 0), edge(i => vv[i] === 0), edge(i => u[i] === 32767), edge(i => vv[i] === 32767)]
  const json = new TextEncoder().encode(JSON.stringify(spec.meshMetadata))
  const bytes: number[] = []
  const push = (size: number, write: (view: DataView) => void) => {const b = new Uint8Array(size); write(new DataView(b.buffer)); bytes.push(...b)}
  const f64 = (v: number) => push(8, d => d.setFloat64(0, v, true)), f32 = (v: number) => push(4, d => d.setFloat32(0, v, true))
  const u32 = (v: number) => push(4, d => d.setUint32(0, v, true)), u16 = (v: number) => push(2, d => d.setUint16(0, v, true))
  ;[1, 2, 3].forEach(f64); f32(spec.meshMinimum); f32(spec.meshMaximum); [4, 5, 6].forEach(f64); f64(7); [8, 9, 10].forEach(f64)
  u32(order.length)
  const zig = (n: number) => (n << 1) ^ (n >> 31)
  for (const list of [u, vv, h]) {let prev = 0; for (const value of list) {u16(zig(value - prev) & 0xffff); prev = value}}
  u32(indices.length / 3)
  let highest = 0
  for (const index of indices) {u16(highest - index); if (index === highest) highest++}
  for (const list of edges) {u32(list.length); list.forEach(u16)}
  bytes.push(1); u32(order.length * 2); for (let i = 0; i < order.length; i++) bytes.push(128, 128)
  bytes.push(2); u32(1); bytes.push(0)
  bytes.push(4); u32(4 + json.length); u32(json.length); bytes.push(...json)
  writeFileSync(here('mesh-1-2-0.terrain'), Uint8Array.from(bytes))
}
if (import.meta.main) {
  writePngFixtures()
  writeTiffFixtures()
  writeMeshFixture()
  console.log('terrain fixtures written')
}
