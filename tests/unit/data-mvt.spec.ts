import {coordinatesOf} from './geometry-fixture'
import {expect, test} from 'bun:test'
import {gzipSync} from 'node:zlib'
import Pbf from 'pbf'
import {VectorTile} from '@mapbox/vector-tile'
import {decodeMvt, readMvt, mvtFeaturesInView, tilesInBounds, MvtFormatError} from '../../dist/data-mvt.js'

// Tiles are written here with pbf (an independent protobuf writer) from the Mapbox Vector Tile specification 2.1, and
// read back both by decodeMvt and by @mapbox/vector-tile, the reference reader of the specification.

function random(seed: number) {
  return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}
}
const zig = (n: number) => n < 0 ? -2 * n - 1 : 2 * n
const command = (id: number, count: number) => (id & 7) | (count << 3)

/** Command stream of a geometry given as parts of tile points. */
type TileValue = string | boolean | Partial<Record<'float' | 'double' | 'int' | 'uint' | 'sint', number>>
type TileFeature = {id?: number; type: number; properties?: Record<string, TileValue>; stream?: number[]; parts?: number[][] | number[][][]}
type TileLayer = {name: string; version?: number; extent?: number; features: TileFeature[]}
function geometryStream(type: number, parts: number[][] | number[][][]) {
  const out = []
  let x = 0, y = 0
  const move = (px: number, py: number) => {out.push(zig(px - x), zig(py - y)); x = px; y = py}
  if (type === 1) {
    out.push(command(1, parts.length))
    for (const [px, py] of parts as number[][]) move(px, py)
    return out
  }
  for (const part of parts as number[][][]) {
    const points = type === 3 ? part.slice(0, -1) : part
    out.push(command(1, 1)); move(points[0][0], points[0][1])
    out.push(command(2, points.length - 1)); for (const p of points.slice(1)) move(p[0], p[1])
    if (type === 3) out.push(command(7, 1))
  }
  return out
}

function writeValue(value: TileValue, pbf: Pbf) {
  if (typeof value === 'string') pbf.writeStringField(1, value)
  else if (typeof value === 'boolean') pbf.writeBooleanField(7, value)
  else if (value.float !== undefined) pbf.writeFloatField(2, value.float)
  else if (value.double !== undefined) pbf.writeDoubleField(3, value.double)
  else if (value.int !== undefined) pbf.writeVarintField(4, value.int)
  else if (value.uint !== undefined) pbf.writeVarintField(5, value.uint)
  else if (value.sint !== undefined) pbf.writeSVarintField(6, value.sint)
}

/** layers: [{name, extent, version, features: [{id, type, parts, properties: {key: value}}]}] */
export function encodeTile(layers: TileLayer[]) {
  const pbf = new Pbf()
  for (const layer of layers) pbf.writeMessage(3, (layer, pbf) => {
    pbf.writeVarintField(15, layer.version ?? 2)
    pbf.writeStringField(1, layer.name)
    const keys: string[] = [], values: TileValue[] = [], keyIndex = new Map(), valueIndex = new Map()
    const index = <T>(map: Map<string, number>, list: T[], item: T, key: string) => {if (!map.has(key)) {map.set(key, list.length); list.push(item)} return map.get(key)!}
    const encoded = layer.features.map(feature => {
      const tags = []
      for (const [key, value] of Object.entries(feature.properties ?? {})) tags.push(index(keyIndex, keys, key, key), index(valueIndex, values, value, JSON.stringify(value) + typeof value))
      return {...feature, tags}
    })
    for (const feature of encoded) pbf.writeMessage(2, (feature, pbf) => {
      if (feature.id !== undefined) pbf.writeVarintField(1, feature.id)
      if (feature.tags.length) pbf.writePackedVarint(2, feature.tags)
      pbf.writeVarintField(3, feature.type)
      pbf.writePackedVarint(4, feature.stream ?? geometryStream(feature.type, feature.parts!))
    }, feature)
    for (const key of keys) pbf.writeStringField(3, key)
    for (const value of values) pbf.writeMessage(4, writeValue, value)
    if (layer.extent !== undefined) pbf.writeVarintField(5, layer.extent)
  }, layer)
  return pbf.finish()
}

/** A rectangle ring, exterior (clockwise on screen, y down) or hole. */
function rectangle(x0: number, y0: number, x1: number, y1: number, hole?: boolean) {
  const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
  return hole ? ring.reverse() : ring
}

function randomLayers(rand: () => number, extent: number) {
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1))
  const coord = () => int(-64, extent + 64)
  const layers = []
  for (let l = 0, count = int(1, 3); l < count; l++) {
    const features = []
    for (let f = 0, n = int(0, 12); f < n; f++) {
      const type = int(1, 3), properties: Record<string, TileValue> = {}
      for (let p = 0, m = int(0, 4); p < m; p++) {
        const kind = int(0, 6), key = 'k' + int(0, 5)
        properties[key] = [`s${int(0, 9)}`, rand() < .5, {float: Math.fround(rand() * 100 - 50)}, {double: rand() * 1e6}, {int: int(0, 1e9)}, {uint: int(0, 1e12)}, {sint: int(-1e9, 1e9)}][kind]
      }
      let parts
      if (type === 1) parts = Array.from({length: int(1, 4)}, () => [coord(), coord()])
      else if (type === 2) parts = Array.from({length: int(1, 3)}, () => Array.from({length: int(2, 6)}, () => [coord(), coord()]))
      else {
        parts = []
        for (let k = 0, polygons = int(1, 3); k < polygons; k++) {
          const x0 = int(0, extent - 200), y0 = int(0, extent - 200), w = int(40, 200), h = int(40, 200)
          parts.push(rectangle(x0, y0, x0 + w, y0 + h, false))
          if (rand() < .5) parts.push(rectangle(x0 + 10, y0 + 10, x0 + 20, y0 + 20, true))
        }
      }
      features.push({id: rand() < .7 ? int(0, 1e6) : undefined, type, parts, properties})
    }
    layers.push({name: `layer${l}`, extent, features})
  }
  return layers
}

const plain = (value: TileValue) => typeof value === 'object' ? value.float ?? value.double ?? value.int ?? value.uint ?? value.sint : value

test('decodeMvt reads 600 synthetic tiles exactly as @mapbox/vector-tile does, at the poles and both antimeridian columns', () => {
  const rand = random(7)
  let features = 0, multiPolygons = 0
  for (let t = 0; t < 600; t++) {
    const z = t % 15, n = 2 ** z
    // Corner tiles first: the polar rows and the columns either side of the antimeridian.
    const x = [0, n - 1][t % 2] ?? 0, y = t % 3 === 0 ? 0 : t % 3 === 1 ? n - 1 : Math.floor(rand() * n)
    const extent = [4096, 512, 8192][t % 3]
    const layers = randomLayers(rand, extent), bytes = encodeTile(layers)
    const ours = decodeMvt(bytes, z, x, y), reference = new VectorTile(new Pbf(bytes))
    // @mapbox/vector-tile leaves out layers without features; decodeMvt keeps them.
    expect(Object.keys(ours).sort()).toEqual(layers.map(l => l.name).sort())
    expect(Object.keys(reference.layers).sort()).toEqual(layers.filter(l => l.features.length).map(l => l.name).sort())
    for (const layer of layers) {
      const theirs = reference.layers[layer.name] ?? {length: 0}, mine = ours[layer.name]
      expect(mine.extent).toBe(extent)
      expect(mine.version).toBe(2)
      expect(mine.features.length).toBe(theirs.length)
      for (let i = 0; i < theirs.length; i++) {
        expect(theirs.feature(i).toGeoJSON(x, y, z)).toEqual(mine.features[i])
        features++
        if (mine.features[i].geometry.type === 'MultiPolygon') multiPolygons++
      }
      // And the properties are the values written.
      layer.features.forEach((feature, i) => {
        expect<unknown>(mine.features[i].properties).toEqual(Object.fromEntries(Object.entries(feature.properties).map(([k, v]) => [k, plain(v)])))
      })
    }
  }
  expect(features).toBeGreaterThan(5000)
  expect(multiPolygons).toBeGreaterThan(500)
})

test('decodeMvt places tile corners on the Web Mercator square analytically', () => {
  const limit = 360 / Math.PI * Math.atan(Math.exp(Math.PI)) - 90 // 85.0511287798066…
  const tile = encodeTile([{name: 'p', extent: 4096, features: [{type: 1, parts: [[0, 0], [2048, 2048], [4096, 4096]]}]}])
  expect(decodeMvt(tile, 0, 0, 0).p.features[0].geometry).toEqual({type: 'MultiPoint', coordinates: [[-180, limit], [0, 0], [180, -limit]]})
  // Tile 1/1/0 is the north-east quarter: its south-west corner is (0, 0).
  expect(coordinatesOf(decodeMvt(tile, 1, 1, 0).p.features[0].geometry, 'MultiPoint')[2]).toEqual([180, 0])
  // Buffer points past the tile keep their position past ±180°.
  const buffer = encodeTile([{name: 'p', extent: 4096, features: [{type: 1, parts: [[-4096, 0]]}]}])
  expect(decodeMvt(buffer, 0, 0, 0).p.features[0].geometry).toEqual({type: 'Point', coordinates: [-540, limit]})
})

test('decodeMvt sorts rings into polygons and holes by winding and keeps the clockwise exteriors of the tile', () => {
  const parts = [rectangle(0, 0, 100, 100), rectangle(10, 10, 20, 20, true), rectangle(200, 200, 300, 300), rectangle(400, 400, 400, 500)]
  const tile = encodeTile([{name: 'a', extent: 4096, features: [{type: 3, parts}]}])
  const geometry = decodeMvt(tile, 0, 0, 0).a.features[0].geometry
  expect(geometry.type).toBe('MultiPolygon')
  expect(coordinatesOf(geometry, 'MultiPolygon').map(p => p.length)).toEqual([2, 1]) // the zero-area ring is dropped
  // Specification 2.1, 4.3.4.4: an exterior ring appears clockwise with y down, so it is clockwise in longitude and
  // latitude as well (positive in this form of the shoelace sum) and a hole counter-clockwise.
  const area = (ring: number[][]) => ring.reduce((s: number, p, i: number) => s + (ring[(i + 1) % ring.length][0] - p[0]) * (ring[(i + 1) % ring.length][1] + p[1]), 0)
  expect(area(coordinatesOf(geometry, 'MultiPolygon')[0][0])).toBeGreaterThan(0)
  expect(area(coordinatesOf(geometry, 'MultiPolygon')[0][1])).toBeLessThan(0)
})

test('decodeMvt filters layers, skips unknown types, keeps 64-bit ids exact and refuses broken tiles', () => {
  const tile = encodeTile([
    {name: 'roads', features: [{type: 2, parts: [[[0, 0], [10, 10]]]}]},
    {name: 'water', features: [{type: 0, stream: [], properties: {}}, {id: 2 ** 60 + 256, type: 1, parts: [[1, 1]]}]},
  ])
  expect(Object.keys(decodeMvt(tile, 3, 1, 2, {layers: ['water']}))).toEqual(['water'])
  const water = decodeMvt(tile, 3, 1, 2).water
  expect(water.features.length).toBe(1)
  expect(water.features[0].id).toBe((2n ** 60n + 256n).toString())
  expect(decodeMvt(new Uint8Array(0), 0, 0, 0)).toEqual({})
  expect(() => decodeMvt(tile.subarray(0, tile.length - 3), 3, 1, 2)).toThrow(MvtFormatError)
  expect(() => decodeMvt(gzipSync(tile), 3, 1, 2)).toThrow(/gzip/)
  expect(() => decodeMvt(tile, 3, 8, 0)).toThrow(RangeError)
  // A tag whose value index lies past the value table of its layer.
  const pbf = new Pbf()
  pbf.writeMessage(3, (_, pbf) => {
    pbf.writeStringField(1, 'x')
    pbf.writeMessage(2, (_, pbf) => {pbf.writePackedVarint(2, [0, 5]); pbf.writeVarintField(3, 1); pbf.writePackedVarint(4, [command(1, 1), 2, 2])}, null)
    pbf.writeStringField(3, 'a')
  }, null)
  expect(() => decodeMvt(pbf.finish(), 0, 0, 0)).toThrow(/Tag index/)
  expect(() => decodeMvt(encodeTile([{name: 'x', features: [{type: 2, stream: [command(2, 1), 2, 2]}]}]), 0, 0, 0)).toThrow(/LineTo before MoveTo/)
  expect(() => decodeMvt(encodeTile([{name: 'x', features: [{type: 2, stream: [command(1, 2), 2]}]}]), 0, 0, 0)).toThrow(MvtFormatError)
})

test('readMvt decompresses gzip bodies; mvtFeaturesInView reads the tiles of a view across the antimeridian', async () => {
  const store = new Map()
  for (const [x, y] of [[3, 1], [0, 1], [3, 2]]) store.set(`2/${x}/${y}`, gzipSync(encodeTile([{name: 'cells', features: [{type: 1, parts: [[2048, 2048]], properties: {cell: `${x}/${y}`}}]}])))
  const source = {read: async (z: number, x: number, y: number) => store.has(`${z}/${x}/${y}`) ? {data: store.get(`${z}/${x}/${y}`)} : null}
  expect((await readMvt(source, 2, 3, 1))!.cells.features[0].properties).toEqual({cell: '3/1'})
  expect(tilesInBounds([170, -10, -170, 10], 2)).toEqual([[2, 3, 1], [2, 0, 1], [2, 3, 2], [2, 0, 2]])
  expect(tilesInBounds([-180, -90, 180, 90], 1)).toEqual([[1, 0, 0], [1, 1, 0], [1, 0, 1], [1, 1, 1]])
  const view = await mvtFeaturesInView(source, [170, -10, -170, 10], 2)
  expect(view.missing).toEqual([[2, 0, 2]])
  expect(view.layers.cells.map(f => f.properties.cell)).toEqual(['3/1', '0/1', '3/2'])
  await expect(mvtFeaturesInView(source, [-180, -85, 180, 85], 4, {maxTiles: 10})).rejects.toThrow(/maxTiles/)
  const controller = new AbortController(); controller.abort()
  await expect(mvtFeaturesInView(source, [170, -10, -170, 10], 2, {signal: controller.signal})).rejects.toThrow()
})
