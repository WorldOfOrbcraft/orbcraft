import {inflateTiff} from './inflateTiff'

const tag = {
  width: 256, height: 257, bits: 258, compression: 259, photometric: 262,
  fillOrder: 266, offsets: 273, orientation: 274, samples: 277, rows: 278,
  byteCounts: 279, planar: 284, predictor: 317, tileWidth: 322, tileHeight: 323,
  tileOffsets: 324, tileByteCounts: 325, extraSamples: 338, format: 339, noData: 42113,
} as const

const short = 3, long = 4, ascii = 2
const fieldBytes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]
const maxCells = 16 * 1024 * 1024

/** Decode the first image's samples for the explicit-bounds buffer API. */
export async function tryDecodeTiffStrips(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  const size = view.byteLength
  if (size < 8) return
  const order = view.getUint16(0)
  if (order !== 0x4949 && order !== 0x4d4d) return
  const little = order === 0x4949
  const u16 = (at: number) => view.getUint16(at, little)
  const u32 = (at: number) => view.getUint32(at, little)
  if (u16(2) !== 42) return
  const ifd = u32(4)
  if (ifd < 8 || ifd > size - 6) return
  const entries = u16(ifd)
  const ifdEnd = ifd + 6 + entries * 12
  if (ifdEnd > size) return

  const fields = new Map<number, {type: number; count: number; offset: number}>()
  for (let entry = ifd + 2; entry < ifdEnd - 4; entry += 12) {
    const id = u16(entry), type = u16(entry + 2), count = u32(entry + 4)
    const bytes = fieldBytes[type] * count
    if (!fieldBytes[type] || fields.has(id)) return
    // Some writers emit an empty ExtraSamples tag for a single grayscale band.
    if (count === 0 && (id !== tag.extraSamples || type !== short)) return
    const offset = bytes <= 4 ? entry + 8 : u32(entry + 8)
    if (offset < 8 || offset + bytes > size) return
    fields.set(id, {type, count, offset})
  }

  const scalar = (id: number, fallback = 0, allowLong = false) => {
    const field = fields.get(id)
    if (!field) return fallback
    if (field.count !== 1) return NaN
    if (field.type === short) return u16(field.offset)
    return allowLong && field.type === long ? u32(field.offset) : NaN
  }
  const compression = scalar(tag.compression, 1)
  const deflate = compression === 8 || compression === 32946
  if ((compression !== 1 && !deflate) || scalar(tag.photometric) !== 1 ||
      scalar(tag.fillOrder, 1) !== 1 || scalar(tag.orientation, 1) !== 1 ||
      scalar(tag.samples, 1) !== 1 || scalar(tag.planar, 1) !== 1 || scalar(tag.predictor, 1) !== 1 ||
      fields.has(tag.tileWidth) || fields.has(tag.tileHeight) || fields.has(tag.tileOffsets) ||
      fields.has(tag.tileByteCounts) || fields.get(tag.extraSamples)?.count) return

  const width = scalar(tag.width, 0, true), height = scalar(tag.height, 0, true)
  const rows = scalar(tag.rows, height, true)
  const cells = width * height
  if (width < 2 || height < 2 || !(cells <= maxCells) || !(rows > 0)) return
  const bits = scalar(tag.bits), format = scalar(tag.format, 1)
  const readSample = sampleReader(little, bits, format)
  if (!readSample || (deflate && typeof DecompressionStream === 'undefined')) return

  const offsets = fields.get(tag.offsets), counts = fields.get(tag.byteCounts)
  const strips = Math.ceil(height / rows)
  const tableReader = (field: typeof offsets) => {
    if (!field || field.count !== strips) return
    if (field.type === short) return (i: number) => u16(field.offset + i * 2)
    if (field.type === long) return (i: number) => u32(field.offset + i * 4)
  }
  const offsetAt = tableReader(offsets), countAt = tableReader(counts)
  if (!offsetAt || !countAt) return
  const sampleBytes = bits / 8
  const bytesAt = (i: number) => Math.min(rows, height - i * rows) * width * sampleBytes
  for (let strip = 0; strip < strips; strip++) {
    const offset = offsetAt(strip), bytes = countAt(strip)
    if (offset < 8 || bytes === 0 || offset + bytes > size || (!deflate && bytes !== bytesAt(strip)) ||
        (offset < ifdEnd && offset + bytes > ifd)) return
  }

  let noData = NaN
  const missing = fields.get(tag.noData)
  if (missing) {
    if (missing.type !== ascii || missing.count > 128 || view.getUint8(missing.offset + missing.count - 1) !== 0) return
    const value = new TextDecoder().decode(new Uint8Array(buffer, missing.offset, missing.count - 1))
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && !/^nan$/i.test(value)) return
    noData = format === 3 && bits === 32 ? Math.fround(Number(value)) : Number(value)
  }

  const values = new Float32Array(cells)
  let index = 0
  for (let strip = 0; strip < strips; strip++) {
    let offset = offsetAt(strip), data = view
    const bytes = bytesAt(strip)
    if (deflate) {
      try {
        const encoded = new Uint8Array(buffer, offset, countAt(strip))
        const decoded = await inflateTiff(encoded, bytes)
        if (decoded.byteLength !== bytes) return
        data = new DataView(decoded)
        offset = 0
      } catch {
        return
      }
    }
    const end = offset + bytes
    for (let at = offset; at < end; at += sampleBytes) {
      const value = readSample(data, at)
      values[index++] = value === noData || !Number.isFinite(value) ? NaN : value
    }
  }
  return {width, height, values}
}

function sampleReader(little: boolean, bits: number, format: number) {
  if (format === 1) {
    if (bits === 8) return (view: DataView, at: number) => view.getUint8(at)
    if (bits === 16) return (view: DataView, at: number) => view.getUint16(at, little)
    if (bits === 32) return (view: DataView, at: number) => view.getUint32(at, little)
  }
  if (format === 2) {
    if (bits === 8) return (view: DataView, at: number) => view.getInt8(at)
    if (bits === 16) return (view: DataView, at: number) => view.getInt16(at, little)
    if (bits === 32) return (view: DataView, at: number) => view.getInt32(at, little)
  }
  if (format === 3) {
    if (bits === 32) return (view: DataView, at: number) => view.getFloat32(at, little)
    if (bits === 64) return (view: DataView, at: number) => view.getFloat64(at, little)
  }
}
