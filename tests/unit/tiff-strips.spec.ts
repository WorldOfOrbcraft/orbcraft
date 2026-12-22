import {expect, test} from 'bun:test'
import {fromArrayBuffer, writeArrayBuffer} from 'geotiff'
import type {Bounds} from '../../src/core/types'
import {decodeGeoTiff} from '../../src/data/geotiff'
import {tryDecodeTiffStrips} from '../../src/data/tiffStrips'

const bounds: Bounds = [10, 20, 14, 25]

async function reference(buffer: ArrayBuffer) {
  const image = await (await fromArrayBuffer(buffer)).getImage()
  const raster = await image.readRasters({samples: [0], interleave: true})
  let missing = image.getGDALNoData()
  if (missing !== null && raster instanceof Float32Array) missing = Math.fround(missing)
  return {
    bounds, width: image.getWidth(), height: image.getHeight(),
    values: Array.from(Float32Array.from(raster, value => value === missing || !Number.isFinite(value) ? NaN : value)),
  }
}

// Two noncontiguous strips with a partial last strip, SHORT inline tables and
// deliberately unaligned samples so parity cannot depend on the host byte order.
function striped(little: boolean, signed: boolean) {
  const offsets = [301, 349]
  const fields: Array<[number, number, number[]]> = [
    [256, 4, [3]], [257, 4, [3]], [258, 3, [signed ? 16 : 32]], [259, 3, [1]],
    [262, 3, [1]], [273, 3, offsets], [274, 3, [1]], [277, 3, [1]], [278, 4, [2]],
    [279, 3, signed ? [12, 6] : [24, 12]], [339, 3, [signed ? 2 : 1]], [42113, 2, [390]],
  ]
  const buffer = new ArrayBuffer(420), view = new DataView(buffer)
  view.setUint16(0, little ? 0x4949 : 0x4d4d)
  view.setUint16(2, 42, little)
  view.setUint32(4, 8, little)
  view.setUint16(8, fields.length, little)
  const noData = signed ? '-32768\0' : '16777217\0'
  new Uint8Array(buffer, 390, noData.length).set(new TextEncoder().encode(noData))
  fields.forEach(([id, type, values], i) => {
    const at = 10 + 12 * i
    view.setUint16(at, id, little)
    view.setUint16(at + 2, type, little)
    view.setUint32(at + 4, type === 2 ? noData.length : values.length, little)
    values.forEach((value, j) => {
      if (type === 3) view.setUint16(at + 8 + 2 * j, value, little)
      else view.setUint32(at + 8, value, little)
    })
  })
  const values = signed
    ? [-40, 42, -32768, 8, -19, 32767, 7, 2, -3]
    : [16777216, 16777217, 0, 8, 4294967295, 300, 7, 2, 3]
  values.forEach((value, i) => {
    const at = offsets[Math.floor(i / 6)] + i % 6 * (signed ? 2 : 4)
    if (signed) view.setInt16(at, value, little)
    else view.setUint32(at, value, little)
  })
  return buffer
}

test('matches the peer on a georeferenced float32 writer fixture', async () => {
  const buffer = writeArrayBuffer(Float32Array.of(0.1, -4.25, Infinity, NaN, -0, 18.5), {
    width: 3, height: 2, GDAL_NODATA: '0.1\0', GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.5, 0.5, 0], ModelTiepoint: [0, 0, 0, -40, 30, 0],
  } as never)
  const expected = await reference(buffer)
  expect(expected.values).toEqual([NaN, -4.25, NaN, NaN, -0, 18.5])
  expect(Array.from(tryDecodeTiffStrips(buffer)!.values)).toEqual(expected.values)
  const grid = await decodeGeoTiff(buffer, bounds)
  expect({...grid, values: Array.from(grid.values)}).toEqual(expected)
  expect(grid.bounds).toBe(bounds)
  grid.values.fill(0)
  expect(Array.from((await decodeGeoTiff(buffer, bounds)).values)).toEqual(expected.values)
})

for (const little of [true, false]) {
  for (const signed of [true, false]) {
    test(`matches the peer across strips (${little ? 'little' : 'big'} endian, ${signed ? 'int16' : 'uint32'})`, async () => {
      const buffer = striped(little, signed)
      const expected = await reference(buffer)
      expect(Array.from(tryDecodeTiffStrips(buffer)!.values)).toEqual(expected.values)
      const grid = await decodeGeoTiff(buffer, bounds)
      expect({...grid, values: Array.from(grid.values)}).toEqual(expected)
      if (!signed) expect(expected.values.slice(0, 3)).toEqual([16777216, NaN, 0])
    })
  }
}

test('uses the peer for a valid layout outside the fast path', async () => {
  const buffer = striped(true, true)
  new DataView(buffer).setUint16(10 + 12 * 6 + 8, 4, true) // Explicit bottom-left orientation.
  expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
  const grid = await decodeGeoTiff(buffer, bounds)
  expect({...grid, values: Array.from(grid.values)}).toEqual(await reference(buffer))
})

test('uses the peer for compressed tiles and BigTIFF', async () => {
  for (const file of ['cog-int16-deflate.tif', 'bigtiff-uint16-packbits.tif']) {
    const buffer = await Bun.file(new URL(`../fixtures/terrain-formats/${file}`, import.meta.url)).arrayBuffer()
    expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
    const grid = await decodeGeoTiff(buffer, bounds)
    expect({...grid, values: Array.from(grid.values)}).toEqual(await reference(buffer))
  }
})

test('declines truncated strip data, unsupported encodings and inconsistent strip tables', () => {
  const buffer = striped(true, true)
  expect(tryDecodeTiffStrips(buffer.slice(0, 352))).toBeUndefined()
  expect(tryDecodeTiffStrips(buffer.slice(0, 15))).toBeUndefined()
  const view = new DataView(buffer)
  view.setUint16(18 + 12 * 3, 5, true) // LZW
  expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
  view.setUint16(18 + 12 * 3, 1, true)
  view.setUint16(20 + 12 * 5, 419, true) // Last strip extends past the end of the file.
  expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
  view.setUint16(20 + 12 * 5, 349, true)
  view.setUint16(18 + 12 * 9, 10, true) // Truncated first strip byte count.
  expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
  view.setUint16(2, 43, true) // BigTIFF
  expect(tryDecodeTiffStrips(buffer)).toBeUndefined()
})
