import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {fromArrayBuffer} from 'geotiff'
import {bytesRangeSource, CogError, cogElevationSource, cogImageBounds, openCogFile, type RangeSource} from '../../src/data/cog'
import {decodeOctNormal, decodeQuantizedMesh, encodeQuantizedMesh, QuantizedMeshError, quantizedMeshVertices, rasterizeQuantizedMesh, readQuantizedMesh} from '../../src/data/quantizedMesh'
import {decodeDemTile, decodePng, demTileGrid, PngError} from '../../src/data/rgbDem'
import {convertLength, epsgOfLengthUnit, lengthUnitFromEpsg, METRES_PER_UNIT, parseLengthUnit, toMetres} from '../../src/data/units'
import * as spec from '../fixtures/terrain-formats/spec'

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/terrain-formats/${name}`, import.meta.url))))

/** A range source that records each request, to prove only the needed bytes are read. */
function counted(bytes: Uint8Array) {
  const inner = bytesRangeSource(bytes, 'counted')
  const requests: [number, number][] = []
  const source: RangeSource = {id: 'counted', read(offset, length, signal) {requests.push([offset, length]); return inner.read(offset, length, signal)}}
  return {source, requests}
}

describe('length units', () => {
  test('exact factors, EPSG codes and names', () => {
    expect(METRES_PER_UNIT.foot).toBe(0.3048)
    expect(METRES_PER_UNIT['us-survey-foot']).toBe(1200 / 3937)
    expect(lengthUnitFromEpsg(9002)).toBe('foot')
    expect(lengthUnitFromEpsg(9003)).toBe('us-survey-foot')
    expect(lengthUnitFromEpsg(1234)).toBeUndefined()
    expect(epsgOfLengthUnit('metre')).toBe(9001)
    for (const [text, unit] of [['m', 'metre'], ['Metres', 'metre'], ['ft', 'foot'], ['feet', 'foot'], ['ftUS', 'us-survey-foot'], ['US survey foot', 'us-survey-foot']] as const) {
      expect(parseLengthUnit(text)).toBe(unit)
    }
    expect(parseLengthUnit('fathom')).toBeUndefined()
    expect(convertLength(1000, 'foot', 'metre')).toBeCloseTo(304.8, 12)
    expect(convertLength(304.8, 'metre', 'foot')).toBeCloseTo(1000, 9)
  })

  test('toMetres masks nodata, applies scale and offset, converts feet and never writes its input', () => {
    const input = Int16Array.of(-32768, 100, 200, 32767)
    const copy = input.slice()
    const metres = toMetres(input, {unit: 'foot', scale: 2, offset: 10, nodata: -32768, validRange: [-1000, 30000]})
    expect(input).toEqual(copy)
    expect(Number.isNaN(metres[0])).toBe(true)
    expect(metres[1]).toBeCloseTo((100 * 2 + 10) * 0.3048, 4)
    expect(metres[2]).toBeCloseTo((200 * 2 + 10) * 0.3048, 4)
    expect(Number.isNaN(metres[3])).toBe(true)
    // A float32 raster's nodata is stored rounded to float32.
    expect(Number.isNaN(toMetres(Float32Array.of(-3.4028234663852886e38), {nodata: -3.4028234663852886e38})[0])).toBe(true)
    expect(Number.isNaN(toMetres(Float32Array.of(Math.fround(-9999.9)), {nodata: -9999.9})[0])).toBe(true)
  })
})

describe('PNG and RGB-encoded DEM tiles', () => {
  test('Terrarium RGB PNG with all five row filters decodes to the exact heights', async () => {
    const tile = await decodeDemTile(fixture('terrarium-6x5.png'), 'terrarium')
    expect([tile.width, tile.height, tile.unit]).toEqual([6, 5, 'metre'])
    expect([...tile.values]).toEqual(spec.terrariumHeights.map(Math.fround))
  })

  test('Terrain-RGB RGBA PNG: 0.1 m steps, transparent pixel missing, mapbox alias', async () => {
    for (const encoding of ['terrain-rgb', 'mapbox'] as const) {
      const tile = await decodeDemTile(fixture('terrain-rgb-3x3.png'), encoding)
      spec.mapboxHeights.forEach((h, i) => Number.isNaN(h) ? expect(Number.isNaN(tile.values[i])).toBe(true) : expect(tile.values[i]).toBeCloseTo(h, 2))
    }
  })

  test('16-bit grey heightmap with scale, offset, unit and nodata', async () => {
    const png = await decodePng(fixture('grey16-4x3.png'))
    expect([png.bitDepth, png.colorType, [...png.samples]]).toEqual([16, 0, spec.grey16Samples])
    const metres = await decodeDemTile(fixture('grey16-4x3.png'), 'grey16', {scale: 0.25, offset: -100, nodata: 0})
    spec.grey16Samples.forEach((s, i) => s === 0 ? expect(Number.isNaN(metres.values[i])).toBe(true) : expect(metres.values[i]).toBeCloseTo(s * 0.25 - 100, 4))
    const feet = await decodeDemTile(fixture('grey16-4x3.png'), 'grey16', {scale: 0.25, offset: -100, nodata: 0, unit: 'foot'})
    expect(feet.values[1]).toBeCloseTo(0 * 0.3048, 6)
    expect(feet.values[2]).toBeCloseTo(100 * 0.3048, 4)
  })

  test('pixel-centre grid of a tile, and refusals', async () => {
    const tile = await decodeDemTile(fixture('terrarium-6x5.png'), 'terrarium')
    const grid = demTileGrid(tile, [0, 0, 6, 5])
    expect(grid.bounds).toEqual([0.5, 0.5, 5.5, 4.5])
    expect(grid.values).toBe(tile.values)
    await expect(decodePng(Uint8Array.of(1, 2, 3))).rejects.toBeInstanceOf(PngError)
    const truncated = fixture('terrarium-6x5.png').slice(0, 60)
    await expect(decodePng(truncated)).rejects.toBeInstanceOf(PngError)
    await expect(decodeDemTile(Uint8Array.of(0xff, 0xd8, 0xff), 'terrarium')).rejects.toBeInstanceOf(PngError)
    // A decodeImage hook takes formats other than PNG.
    const hooked = await decodeDemTile(Uint8Array.of(0), 'terrarium', {decodeImage: async () => ({width: 1, height: 1, rgba: Uint8Array.of(128, 0, 0, 255)})})
    expect([...hooked.values]).toEqual([0])
  })
})

describe('Cloud-Optimized GeoTIFF without the geotiff peer', () => {
  test('tiled Int16 Deflate + predictor 2: header, georeferencing, units, nodata, overview', async () => {
    const cog = await openCogFile(fixture('cog-int16-deflate.tif'))
    expect([cog.littleEndian, cog.bigTiff, cog.images.length]).toEqual([true, false, 2])
    const [base, overview] = cog.images
    expect([base.width, base.height, base.tileWidth, base.tileHeight, base.tilesAcross, base.tilesDown]).toEqual([40, 24, 16, 16, 3, 2])
    expect([base.compression, base.predictor, base.sampleFormat, base.bitsPerSample]).toEqual([8, 2, 2, 16])
    expect([base.nodata, base.unit, base.epsg, base.pixelIsPoint]).toEqual([-32768, 'foot', 4326, false])
    expect([overview.isOverview, overview.width, overview.unit, overview.nodata]).toEqual([true, 20, 'foot', -32768])
    expect(cogImageBounds(base).map(v => +v.toFixed(9))).toEqual([10, 40, 14, 42.4])
    expect(cogImageBounds(overview).map(v => +v.toFixed(9))).toEqual([10, 40, 14, 42.4])
    expect(cog.pyramid.map(i => i.width)).toEqual([40, 20])
    const all = await cog.readWindow(base, [0, 0, 40, 24])
    for (let y = 0; y < 24; y++) for (let x = 0; x < 40; x++) expect(all[y * 40 + x]).toBe(spec.cogA.value(x, y))
    const small = await cog.readWindow(overview, [0, 0, 20, 12])
    for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) expect(small[y * 20 + x]).toBe(spec.cogAOverview(x, y))
    // Partial and out-of-image windows: outside pixels are NaN.
    const edge = await cog.readWindow(base, [38, 22, 42, 26])
    expect(edge[0]).toBe(spec.cogA.value(38, 22))
    expect(Number.isNaN(edge[2])).toBe(true)
    const metres = await cog.readElevationWindow(base, [20, 10, 24, 11])
    expect(Number.isNaN(metres[0])).toBe(true)
    expect(metres[3]).toBeCloseTo(spec.cogA.value(23, 10) * 0.3048, 3)
  })

  // geotiff.js reads a big-endian file's floating-point-predicted samples in file order, but the predictor (libtiff
  // fpAcc, tech note 3) yields host-order bytes, so that fixture is checked against its definition only (next test).
  test('agrees with geotiff.js sample for sample on the little-endian fixtures', async () => {
    for (const name of ['cog-int16-deflate.tif', 'bigtiff-uint16-packbits.tif']) {
      const bytes = fixture(name)
      const reference = await fromArrayBuffer(bytes.slice().buffer)
      const cog = await openCogFile(bytes)
      for (let index = 0; index < cog.images.length; index++) {
        const image = cog.images[index], other = await reference.getImage(index)
        for (let sample = 0; sample < image.samplesPerPixel; sample++) {
          const expected = await other.readRasters({samples: [sample], interleave: true})
          const actual = await cog.readWindow(image, [0, 0, image.width, image.height], {sample})
          expect([...actual]).toEqual([...expected].map(v => Math.fround(v)))
        }
      }
    }
  })

  test('big-endian strips, LZW, floating-point predictor, GDAL scale/offset/unit, PixelIsPoint', async () => {
    const cog = await openCogFile(fixture('cog-float32-lzw-be.tif'))
    const image = cog.images[0]
    expect([cog.littleEndian, image.tiled, image.tileHeight, image.tilesDown, image.compression, image.predictor]).toEqual([false, false, 4, 3, 5, 3])
    expect([image.scale, image.offset, image.unit, image.pixelIsPoint]).toEqual([0.5, 10, 'metre', true])
    expect(image.transform).toEqual([0.25, 0, -30, 0, -0.25, 5])
    const raw = await cog.readWindow(image, [0, 0, 12, 10])
    for (let y = 0; y < 10; y++) for (let x = 0; x < 12; x++) expect(raw[y * 12 + x]).toBe(spec.cogB.value(x, y))
    const metres = await cog.readElevationWindow(image, [3, 9, 4, 10])
    expect(metres[0]).toBeCloseTo(spec.cogB.value(3, 9) * 0.5 + 10, 4)
  })

  test('BigTIFF with planar samples and PackBits', async () => {
    const cog = await openCogFile(fixture('bigtiff-uint16-packbits.tif'))
    const image = cog.images[0]
    expect([cog.bigTiff, image.planarConfiguration, image.samplesPerPixel, image.compression]).toEqual([true, 2, 2, 32773])
    for (const sample of [0, 1]) {
      const values = await cog.readWindow(image, [0, 0, 10, 9], {sample})
      for (let y = 0; y < 9; y++) for (let x = 0; x < 10; x++) expect(values[y * 10 + x]).toBe(spec.cogC.value(sample, x, y))
    }
    await expect(cog.readWindow(image, [0, 0, 1, 1], {sample: 2})).rejects.toBeInstanceOf(CogError)
  })

  test('range reads: one header read, merged tile reads, a decoded-tile cache', async () => {
    const bytes = fixture('cog-int16-deflate.tif')
    const {source, requests} = counted(bytes)
    const cog = await openCogFile(source, {headerBytes: 1024})
    const afterOpen = requests.length
    expect(afterOpen).toBeLessThanOrEqual(2)
    // One tile: one tile read (the offset arrays were in the header).
    await cog.readWindow(cog.images[0], [0, 0, 4, 4])
    expect(requests.length - afterOpen).toBe(1)
    const read = requests.at(-1)!
    expect(read[1]).toBeLessThan(bytes.length / 2)
    // The same tile again comes from the decoded-tile cache.
    await cog.readWindow(cog.images[0], [1, 1, 3, 3])
    expect(requests.length - afterOpen).toBe(1)
    expect(cog.diagnostics.tileCacheHits).toBe(1)
    // The whole image: the five other tiles lie next to each other and are read with one merged request.
    const before = requests.length
    await cog.readWindow(cog.images[0], [0, 0, 40, 24])
    expect(requests.length - before).toBe(1)
  })

  test('elevation source: metres, overview choice, NaN outside, abort', async () => {
    const source = cogElevationSource(fixture('cog-int16-deflate.tif'))
    // Nodes on base pixel centres: 10.05°E + 0.1°·i, 42.35°N − 0.1°·j.
    const fine = await source.read({bounds: [10.05, 41.35, 10.95, 42.35], width: 10, height: 11})
    expect(fine.values[0]).toBeCloseTo(spec.cogA.value(0, 0) * 0.3048, 3)
    expect(fine.values[10 * 10 + 9]).toBeCloseTo(spec.cogA.value(9, 10) * 0.3048, 3)
    // A coarse request (0.2° nodes) reads the overview at its pixel centres.
    const cog = await source.file()
    const before = cog.diagnostics.tilesDecoded
    const coarse = await source.read({bounds: [10.1, 40.1, 13.9, 42.3], width: 20, height: 12})
    expect(coarse.values[0]).toBeCloseTo(spec.cogAOverview(0, 0) * 0.3048, 3)
    expect(cog.diagnostics.tilesDecoded - before).toBe(2)
    const outside = await source.read({bounds: [20, 0, 21, 1], width: 2, height: 2})
    expect([...outside.values].every(Number.isNaN)).toBe(true)
    const controller = new AbortController()
    controller.abort()
    const fresh = cogElevationSource(fixture('cog-int16-deflate.tif'))
    await expect(fresh.read({bounds: [10, 40, 11, 41], width: 2, height: 2, signal: controller.signal})).rejects.toThrow()
  })

  test('malformed input fails with CogError', async () => {
    await expect(openCogFile(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8))).rejects.toBeInstanceOf(CogError)
    const bytes = fixture('cog-int16-deflate.tif').slice()
    bytes[2] = 99
    await expect(openCogFile(bytes)).rejects.toThrow(/version/)
    // An unsupported codec names itself, and the decompress hook can supply it.
    const codec = fixture('cog-int16-deflate.tif').slice()
    const cog = await openCogFile(codec)
    ;(cog.images[0] as {compression: number}).compression = 50000
    await expect(cog.readWindow(cog.images[0], [0, 0, 2, 2])).rejects.toThrow(/50000/)
  })
})

describe('quantized-mesh', () => {
  const bytes = fixture('mesh-1-2-0.terrain')

  test('header, zig-zag vertices, high-water indices, edges and extensions', () => {
    const mesh = decodeQuantizedMesh(bytes)
    expect(mesh.header.center).toEqual([1, 2, 3])
    expect([mesh.header.minimumHeight, mesh.header.maximumHeight]).toEqual([spec.meshMinimum, spec.meshMaximum])
    expect(mesh.header.boundingSphere).toEqual({center: [4, 5, 6], radius: 7})
    expect(mesh.header.horizonOcclusionPoint).toEqual([8, 9, 10])
    expect([mesh.u.length, mesh.indices.length]).toEqual([9, 24])
    expect(mesh.indices).toBeInstanceOf(Uint16Array)
    expect(mesh.extensions).toEqual([1, 2, 4])
    expect(mesh.metadata).toEqual(spec.meshMetadata)
    expect([...mesh.waterMask!]).toEqual([0])
    expect([mesh.edges.west.length, mesh.edges.south.length, mesh.edges.east.length, mesh.edges.north.length]).toEqual([3, 3, 3, 3])
    for (const i of mesh.edges.west) expect(mesh.u[i]).toBe(0)
    for (const i of mesh.edges.north) expect(mesh.v[i]).toBe(32767)
    // Each vertex keeps the height of its grid position.
    for (let i = 0; i < 9; i++) {
      const column = Math.round(mesh.u[i] / 16383.5), row = Math.round(mesh.v[i] / 16383.5)
      expect(mesh.height[i]).toBe(spec.meshGridHeights[row * 3 + column])
    }
    const n = decodeOctNormal(mesh.normals![0], mesh.normals![1])
    expect(n[2]).toBeCloseTo(1, 4)
  })

  test('the encoder reproduces the fixture byte for byte', () => {
    const mesh = decodeQuantizedMesh(bytes)
    expect(encodeQuantizedMesh(mesh)).toEqual(bytes)
  })

  test('vertices and rasterisation in metres over the tile bounds', () => {
    const mesh = decodeQuantizedMesh(bytes)
    const vertices = quantizedMeshVertices(mesh, spec.meshTile.bounds)
    const scale = (spec.meshMaximum - spec.meshMinimum) / 32767
    for (let i = 0; i < 9; i++) {
      expect(vertices[i * 3]).toBeCloseTo(mesh.u[i] / 32767 * 90, 9)
      expect(vertices[i * 3 + 1]).toBeCloseTo(-90 + mesh.v[i] / 32767 * 90, 9)
      expect(vertices[i * 3 + 2]).toBeCloseTo(spec.meshMinimum + mesh.height[i] * scale, 6)
    }
    const grid = rasterizeQuantizedMesh(mesh, spec.meshTile.bounds, 5, 5)
    expect([...grid.values].some(Number.isNaN)).toBe(false)
    // Grid corners are mesh vertices; node (0, 4) is the south-west corner (grid row 4 is south).
    expect(grid.values[4 * 5]).toBeCloseTo(spec.meshMinimum + spec.meshGridHeights[0] * scale, 3)
    expect(grid.values[0 * 5 + 4]).toBeCloseTo(spec.meshMinimum + spec.meshGridHeights[8] * scale, 3)
    // Next to the centre vertex (height 32767 = maximum; the node sits half a quantum from it).
    expect(grid.values[2 * 5 + 2]).toBeCloseTo(spec.meshMaximum, 1)
  })

  test('gzip, 32-bit indices and malformed tiles', async () => {
    expect(() => decodeQuantizedMesh(gzipSync(bytes))).toThrow(QuantizedMeshError)
    expect((await readQuantizedMesh(gzipSync(bytes))).u.length).toBe(9)
    expect(() => decodeQuantizedMesh(bytes.subarray(0, 100))).toThrow(QuantizedMeshError)
    // A mesh of more than 65536 vertices switches to 4-byte indices aligned to 4 bytes.
    const count = 65537
    const u = Uint16Array.from({length: count}, (_, i) => i % 32768), v = Uint16Array.from({length: count}, (_, i) => Math.floor(i / 32768))
    // Make indices introduce every vertex in order: one long fan.
    const fan: number[] = [0, 1, 2]
    for (let next = 3; next < count; next++) fan.push(0, next - 1, next)
    const big = encodeQuantizedMesh({header: decodeQuantizedMesh(bytes).header, u, v, height: new Uint16Array(count), indices: fan})
    const decoded = decodeQuantizedMesh(big)
    expect(decoded.indices).toBeInstanceOf(Uint32Array)
    expect(decoded.indices.at(-1)).toBe(count - 1)
    expect(decoded.edges.west.length).toBe(3)
  })
})
