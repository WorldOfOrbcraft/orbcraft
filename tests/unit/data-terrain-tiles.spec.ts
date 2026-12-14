import {expect, test} from 'bun:test'
import {decodeTerrainPixel, decodeTerrainRgba, encodeTerrainRgba, mosaicTerrainTiles, terrainTilesFor} from '../../dist/data-terrain-tiles.js'
import {decodeElevationPixels} from '../../dist/data-xyz.js'

// Formulas: Terrarium, Tilezen joerd documentation (height = R·256 + G + B/256 − 32768); Terrain-RGB, Mapbox
// documentation of Terrain-RGB v1 (height = −10000 + (R·65536 + G·256 + B)·0.1).

function random(seed: number) {
  return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}
}

test('the two encodings decode the documented anchor pixels', () => {
  expect(decodeTerrainPixel(128, 0, 0, 'terrarium')).toBe(0)
  expect(decodeTerrainPixel(0, 0, 0, 'terrarium')).toBe(-32768)
  expect(decodeTerrainPixel(128, 1, 128, 'terrarium')).toBe(1.5)
  expect(decodeTerrainPixel(1, 134, 160, 'terrain-rgb')).toBeCloseTo(0, 9) // 100000 steps of 0.1 m above −10000 m
  expect(decodeTerrainPixel(0, 0, 0, 'terrain-rgb')).toBe(-10000)
  expect(() => Reflect.apply(decodeTerrainPixel, undefined, [0, 0, 0, 'png'])).toThrow(TypeError)
})

test('encodeTerrainRgba and decodeTerrainRgba round-trip every byte triple drawn and agree with decodeElevationPixels', () => {
  const rand = random(3)
  for (const encoding of ['terrarium', 'terrain-rgb'] as const) {
    const rgba = new Uint8ClampedArray(4 * 20000)
    for (let i = 0; i < rgba.length; i++) rgba[i] = i % 4 === 3 ? (rand() < .05 ? 0 : 255) : Math.floor(rand() * 256)
    for (let i = 0; i < rgba.length; i += 4) if (!rgba[i + 3]) rgba[i] = rgba[i + 1] = rgba[i + 2] = 0
    const metres = decodeTerrainRgba(rgba, encoding)
    // The existing decoder of /data/xyz, written separately, gives the same metres.
    expect(Array.from(metres)).toEqual(Array.from(decodeElevationPixels(rgba, 100, 200, [0, 0, 1, 1], encoding).values))
    // Float32 metres hold Terrarium exactly; Terrain-RGB steps of 0.1 m survive float32 rounding up to 1.67e6 m.
    const steps = new Float64Array(metres.length)
    for (let i = 0; i < rgba.length / 4; i++) steps[i] = rgba[4 * i + 3] ? decodeTerrainPixel(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], encoding) : NaN
    expect(Array.from(encodeTerrainRgba(steps, encoding))).toEqual(Array.from(rgba))
  }
})

test('encodeTerrainRgba rounds to the nearest step and refuses or clamps heights out of range', () => {
  expect(Array.from(encodeTerrainRgba([0, 1.5, -0.001, 8848.86, NaN], 'terrarium'))).toEqual([128, 0, 0, 255, 128, 1, 128, 255, 128, 0, 0, 255, 162, 144, 220, 255, 0, 0, 0, 0])
  expect(Array.from(encodeTerrainRgba([0.04, 0.06], 'terrain-rgb'))).toEqual([1, 134, 160, 255, 1, 134, 161, 255])
  expect(() => encodeTerrainRgba([40000], 'terrarium')).toThrow(RangeError)
  expect(() => encodeTerrainRgba([-10001], 'terrain-rgb')).toThrow(RangeError)
  expect(Array.from(encodeTerrainRgba([40000, -40000], 'terrarium', {outOfRange: 'clamp'}))).toEqual([255, 255, 255, 255, 0, 0, 0, 255])
})

/** Web Mercator pixel coordinates of a node, written with asinh instead of the log-tan of the module. */
const mercator = (lon: number, lat: number, world: number) => [(lon + 180) / 360 * world, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * world]

/** Tiles of zoom z whose pixels hold f at their centres, in the given encoding. */
function tilesOf(z: number, size: number, f: (u: number, v: number) => number, encoding: 'terrain-rgb' | 'terrarium', keep: (x: number, y: number) => boolean = () => true) {
  const n = 2 ** z, tiles = []
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!keep(x, y)) continue
    const values = new Float64Array(size * size)
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) values[j * size + i] = f(x * size + i + .5, y * size + j + .5)
    tiles.push({x, y, size, rgba: encodeTerrainRgba(values, encoding)})
  }
  return tiles
}

test('bilinear mosaics reproduce a height linear in Mercator pixels across tile seams', () => {
  // Bilinear interpolation between pixel centres is exact for a function linear in the pixel coordinates, so the
  // expected value of every node is that function at the node. Steps of 1/256 m keep Terrarium exact.
  const z = 3, size = 8, world = 2 ** z * size
  const f = (u: number, v: number) => Math.round((u * 3 - v * 1.25 + 100) * 256) / 256
  const exact = (u: number, v: number) => u * 3 - v * 1.25 + 100
  // f is exact at centres when 3u − 1.25v has at most 8 binary places: u, v are halves, so it is.
  for (let u = .5; u < 4; u++) expect(f(u, u)).toBe(exact(u, u))
  const tiles = tilesOf(z, size, f, 'terrarium')
  const bounds: [number, number, number, number] = [-150, -60, 150, 70], width = 61, height = 27
  const grid = mosaicTerrainTiles(tiles, {zoom: z, encoding: 'terrarium', bounds, width, height})
  let checked = 0
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    const lon = bounds[0] + (bounds[2] - bounds[0]) * c / (width - 1), lat = bounds[3] - (bounds[3] - bounds[1]) * r / (height - 1)
    const [u, v] = mercator(lon, lat, world)
    if (u < .5 || u > world - .5 || v < .5 || v > world - .5) continue
    expect(Math.abs(grid.values[r * width + c] - exact(u, v))).toBeLessThan(2e-3)
    checked++
  }
  expect(checked).toBe(width * height)
  expect(grid.bounds).toEqual(bounds)
})

test('nearest mosaics take the pixel that holds the node, across the antimeridian, and leave gaps as NaN', () => {
  const z = 2, size = 4, world = 2 ** z * size
  // A height that names its pixel: 100 · column + row, in whole metres.
  const f = (u: number, v: number) => 100 * Math.floor(u) + Math.floor(v)
  const tiles = tilesOf(z, size, f, 'terrain-rgb', (x: number, y: number) => !(x === 0 && y === 2))
  const bounds: [number, number, number, number] = [150, -80, 250, 86], width = 41, height = 34
  const grid = mosaicTerrainTiles(tiles, {zoom: z, encoding: 'terrain-rgb', bounds, width, height, sampling: 'nearest'})
  let gaps = 0
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    const lon = bounds[0] + (bounds[2] - bounds[0]) * c / (width - 1), lat = bounds[3] - (bounds[3] - bounds[1]) * r / (height - 1)
    const value = grid.values[r * width + c]
    if (lat > 85.0511287798066) {expect(value).toBeNaN(); gaps++; continue}
    const [u, v] = mercator(lon, lat, world), column = Math.floor(u) % world, row = Math.min(world - 1, Math.floor(v))
    if (Math.floor(column / size) === 0 && Math.floor(row / size) === 2) {expect(value).toBeNaN(); gaps++; continue}
    expect(value).toBeCloseTo(f(column, row), 3)
  }
  expect(gaps).toBeGreaterThan(width)
  // Longitudes past 180 read the tiles of the western hemisphere.
  expect(grid.values[width - 1 + 10 * width]).not.toBeNaN()
})

test('mosaics refuse inconsistent tiles; terrainTilesFor lists the tiles with the bilinear margin, wrapping', () => {
  const tile = {x: 0, y: 0, size: 2, rgba: new Uint8ClampedArray(16)}
  expect(() => mosaicTerrainTiles([], {zoom: 0, encoding: 'terrarium', bounds: [-1, -1, 1, 1] as [number, number, number, number], width: 2, height: 2})).toThrow(/No tiles/)
  expect(() => mosaicTerrainTiles([tile, tile], {zoom: 0, encoding: 'terrarium', bounds: [-1, -1, 1, 1] as [number, number, number, number], width: 2, height: 2})).toThrow(/twice/)
  expect(() => mosaicTerrainTiles([{...tile, x: 1}], {zoom: 0, encoding: 'terrarium', bounds: [-1, -1, 1, 1] as [number, number, number, number], width: 2, height: 2})).toThrow(/outside/)
  expect(() => mosaicTerrainTiles([{...tile, rgba: new Uint8ClampedArray(15)}], {zoom: 0, encoding: 'terrarium', bounds: [-1, -1, 1, 1] as [number, number, number, number], width: 2, height: 2})).toThrow(/bytes/)
  // A transparent tile is no coverage.
  expect(Array.from(mosaicTerrainTiles([tile], {zoom: 0, encoding: 'terrarium', bounds: [-1, -1, 1, 1] as [number, number, number, number], width: 2, height: 2}).values).every(Number.isNaN)).toBe(true)
  expect(terrainTilesFor([170, -10, 190, 10], 2)).toEqual([[3, 1], [0, 1], [3, 2], [0, 2]])
  expect(terrainTilesFor([-10, 89, 10, 90], 1)).toEqual([[0, 0], [1, 0]])
})
