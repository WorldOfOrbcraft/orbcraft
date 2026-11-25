import {afterAll, beforeAll, expect, it} from 'vitest'
import {createServer, type Server} from 'node:http'
import {writeArrayBuffer} from 'geotiff'
import {cogSource, decodeGeoTiff, pmtilesSource} from '../../src/data'
let server: Server, url: string
const tiff = writeArrayBuffer(new Uint16Array([10, 20, 30, 40]), {width: 2, height: 2, ModelPixelScale: [180, 90, 0], ModelTiepoint: [0, 0, 0, -180, 90, 0], GeographicTypeGeoKey: 4326})
const area = writeArrayBuffer(new Uint16Array([10, 20, 30, 40, 999, 60, 70, 80, 90]), {width: 3, height: 3, ModelPixelScale: [2, 2, 0], ModelTiepoint: [0, 0, 0, 0, 6, 0], GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 1, GDAL_NODATA: '999\0'})
const points = writeArrayBuffer(new Uint16Array([10, 20, 30, 40]), {width: 2, height: 2, ModelPixelScale: [0.1, 0.1, 0], ModelTiepoint: [1, 1, 0, 130.2, 30.1, 0], GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 2})
const archive = new Uint8Array(136), header = new DataView(archive.buffer)
archive.set(new TextEncoder().encode('PMTiles')); archive[7] = 3
for (const [offset, value] of [[8, 127], [16, 5], [24, 132], [32, 0], [40, 132], [48, 0], [56, 132], [64, 4], [72, 1], [80, 1], [88, 1]]) header.setBigUint64(offset, BigInt(value), true)
archive[96] = 1; archive[97] = 1; archive[98] = 1; archive[99] = 1
archive.set([1, 0, 1, 4, 1], 127); archive.set([11, 22, 33, 44], 132)
beforeAll(async () => {
  server = createServer((request, response) => {
    const data = request.url === '/terrain.tif' ? new Uint8Array(tiff) : request.url === '/area.tif' ? new Uint8Array(area) : request.url === '/points.tif' ? new Uint8Array(points) : archive
    const match = request.headers.range?.match(/bytes=(\d+)-(\d+)/), start = match ? Number(match[1]) : 0, end = match ? Math.min(data.length - 1, Number(match[2])) : data.length - 1
    response.writeHead(match ? 206 : 200, {'content-type': 'application/octet-stream', 'content-length': end - start + 1, ...(match ? {'content-range': `bytes ${start}-${end}/${data.length}`} : {}), etag: 'fixture-v1'})
    response.end(data.subarray(start, end + 1))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); url = `http://127.0.0.1:${(server.address() as {port: number}).port}`
})
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))
it('decodes a real GeoTIFF and reads it through HTTP range requests', async () => {
  const decoded = await decodeGeoTiff(tiff, [-180, -90, 180, 90])
  expect([...decoded.values]).toEqual([10, 20, 30, 40])
  const streamed = await cogSource(url + '/terrain.tif').read({bounds: [-180, -90, 180, 90], width: 2, height: 2})
  expect([...streamed.values]).toEqual([10, 20, 30, 40])
})
it('aligns pixel centres with output nodes and keeps missing coverage out of interpolation', async () => {
  const source = cogSource(url + '/area.tif')
  const centres = await source.read({bounds: [1, 1, 5, 5], width: 3, height: 3})
  expect([...centres.values]).toEqual([10, 20, 30, 40, NaN, 60, 70, 80, 90])
  const partial = await source.read({bounds: [-1, 4, 3, 5], width: 5, height: 2})
  expect([...partial.values]).toEqual([NaN, 10, 10, 15, 20, NaN, 25, 25, NaN, NaN])
  const decoded = await decodeGeoTiff(area, [1, 1, 5, 5])
  expect(decoded.values[4]).toBeNaN()
})
it('uses integer raster coordinates for PixelIsPoint and honors a nonzero tie point', async () => {
  const grid = await cogSource(url + '/points.tif').read({bounds: [130.1, 30.1, 130.2, 30.2], width: 3, height: 3})
  expect([...grid.values]).toEqual([10, 15, 20, 20, 25, 30, 30, 35, 40])
})
it('reads header and tile bytes from a real PMTiles v3 range archive', async () => {
  const source = pmtilesSource(url + '/world.pmtiles')
  expect((await source.header()).specVersion).toBe(3)
  const tile = await source.read(0, 0, 0)
  expect([...new Uint8Array(tile!.data)]).toEqual([11, 22, 33, 44])
  expect(await source.read(1, 0, 0)).toBeNull()
})
