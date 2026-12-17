import {expect, test} from 'bun:test'
import {ByteCache, HttpRangeReader, type HttpRange} from '../../src/data/cache'
import {openCog} from '../../src/data'

const asset = Uint8Array.from({length: 30}, (_, index) => index)

function origin(body = asset) {
  const requested: string[] = []
  let etag = '"fixture"'
  const fetch = async (_: RequestInfo | URL, options?: RequestInit) => {
    options?.signal?.throwIfAborted()
    const range = new Headers(options?.headers).get('range')!
    requested.push(range)
    const [start, end] = range.slice(6).split('-').map(Number)
    const last = Math.min(end, body.length - 1)
    return new Response(body.slice(start, last + 1), {status: 206, headers: {
      'content-range': `bytes ${start}-${last}/${body.length}`,
      etag,
    }})
  }
  return {fetch, requested, change: () => { etag = '"changed"' }}
}

test('aligned reads reuse bytes across windows and readers with a shared immutable cache', async () => {
  for (const alignChunks of [false, true]) {
    const {fetch, requested} = origin()
    const cache = new ByteCache<HttpRange>(64, chunk => chunk.bytes.byteLength)
    const reader = () => new HttpRangeReader('https://example.test/raster', {fetch, cache, version: 'fixture', chunkBytes: 8, alignChunks})
    const first = await reader().read(2, 13)
    first.bytes.fill(0)
    const second = await reader().read(6, 15)
    expect(second.bytes).toEqual(asset.slice(6, 16))
    expect(requested).toEqual(alignChunks ? ['bytes=0-7', 'bytes=8-15'] : ['bytes=2-9', 'bytes=10-13', 'bytes=6-13', 'bytes=14-15'])
  }
})

test('aligned reads clip both to EOF and to the requested window', async () => {
  const {fetch, requested} = origin()
  const reader = new HttpRangeReader('https://example.test/raster', {fetch, alignChunks: true, chunkBytes: 8})
  await expect(reader.read(30, 35)).rejects.toThrow('starts beyond EOF')
  const range = await reader.read(24, 32)
  expect(range).toEqual({bytes: asset.slice(24), start: 24, end: 29, total: 30, etag: '"fixture"'})
  expect(requested).toEqual(['bytes=24-31', 'bytes=24-31'])
})

test('one cancelled subscriber leaves the shared aligned range available', async () => {
  const {fetch, requested} = origin()
  const reader = new HttpRangeReader('https://example.test/raster', {fetch, alignChunks: true, chunkBytes: 8})
  const caller = new AbortController()
  const cancelled = reader.read(1, 3, caller.signal)
  const other = reader.read(2, 6)
  caller.abort()
  await expect(cancelled).rejects.toHaveProperty('name', 'AbortError')
  expect((await other).bytes).toEqual(asset.slice(2, 7))
  expect(requested).toEqual(['bytes=0-7'])
})

test('aligned reads reject a changed validator', async () => {
  const {fetch, change} = origin()
  const reader = new HttpRangeReader('https://example.test/raster', {fetch, alignChunks: true, chunkBytes: 8})
  await reader.read(0, 0)
  change()
  await expect(reader.read(8, 12)).rejects.toThrow('pinned asset version')
})

test('aligned reads assemble multiple workers within the reader concurrency limit', async () => {
  const {fetch, requested} = origin()
  let active = 0
  let peak = 0
  const reader = new HttpRangeReader('https://example.test/raster', {
    alignChunks: true, chunkBytes: 4, concurrency: 2,
    fetch: async (url, options) => {
      peak = Math.max(peak, ++active)
      try {
        return await fetch(url, options)
      } finally {
        active--
      }
    },
  })
  expect((await reader.read(3, 50)).bytes).toEqual(asset.slice(3))
  expect(peak).toBe(2)
  expect(requested).toEqual(['bytes=0-3', 'bytes=4-7', 'bytes=8-11', 'bytes=12-15', 'bytes=16-19', 'bytes=20-23', 'bytes=24-27', 'bytes=28-31'])
})

test('openCog forwards aligned range options through its public entry point', async () => {
  // A little-endian, uncompressed grayscale TIFF with one strip of two pixels.
  const tags = [[256, 2], [257, 1], [258, 8], [259, 1], [262, 1], [273, 122], [277, 1], [278, 1], [279, 2]]
  const buffer = new ArrayBuffer(124)
  const view = new DataView(buffer)
  view.setUint16(0, 0x4949)
  view.setUint16(2, 42, true)
  view.setUint32(4, 8, true)
  view.setUint16(8, tags.length, true)
  tags.forEach(([tag, value], index) => {
    const offset = 10 + index * 12
    view.setUint16(offset, tag, true)
    view.setUint16(offset + 2, 4, true)
    view.setUint32(offset + 4, 1, true)
    view.setUint32(offset + 8, value, true)
  })
  const bytes = new Uint8Array(buffer)
  bytes.set([10, 200], 122)
  const {fetch, requested} = origin(bytes)
  const cache = new ByteCache<HttpRange>(128, chunk => chunk.bytes.byteLength)
  const tiff = await openCog('https://example.test/raster.tif', {
    range: {fetch, cache, version: 'fixture', alignChunks: true, chunkBytes: 32},
  })
  const image = await tiff.getImage()
  const pixels = await image.readRasters({interleave: true})
  expect([pixels.width, pixels.height]).toEqual([2, 1])
  expect(Array.from(pixels)).toEqual([10, 200])
  expect(requested).toEqual(['bytes=0-31', 'bytes=32-63', 'bytes=64-95', 'bytes=96-127'])
})
