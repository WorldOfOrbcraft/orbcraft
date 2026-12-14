import {describe, expect, test} from 'bun:test'
import {
  buildRegionTopology as buildTopology, checkRegionTopology, decodeRegionLayers, decodeRegionTopology, encodeRegionLayers as encodeLayers, encodeRegionTopology,
  rankRegionTopology, topologyAtLevel, topologyToLayers, REGION_ENCODING_FORMAT, SHARED_REGION_ENCODING_FORMAT,
} from '../../src/content/index.ts'

// These check the format with the source's ring starts kept: 0.20.0 made junction starts the default (#161).
const buildRegionTopology = (layers: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], options = {}) => buildTopology(layers, {ringStarts: true, ...options})
const encodeRegionLayers = (layers: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], options = {}) => encodeLayers(layers, {ringStarts: true, ...options})

const SIZE = 5
/** The corners of a SIZE×SIZE grid of unit cells, moved a little off the lattice; neighbours share them exactly. */
const corners = Array.from({length: SIZE + 1}, (_, i) => Array.from({length: SIZE + 1}, (_, j) => {
  const edge = i === 0 || j === 0 || i === SIZE || j === SIZE
  return [i + (edge ? 0 : ((i * 7 + j * 3) % 5 - 2) * 0.0375), j + (edge ? 0 : ((i * 3 + j * 11) % 7 - 3) * 0.0275)]
}))
const cellRing = (i: number, j: number) => [corners[i][j], corners[i + 1][j], corners[i + 1][j + 1], corners[i][j + 1], corners[i][j]]
/** One geometry object per cell: slices that keep a cell hand over the same object, as a site's own tables do. */
const cellShapes = Array.from({length: SIZE * SIZE}, (_, k) => ({type: 'Polygon' as const, coordinates: [cellRing(Math.floor(k / SIZE), k % SIZE)]}))
/** Two cells that do not touch, held as one region. */
const pairShape = {type: 'MultiPolygon' as const, coordinates: [[cellRing(0, 0)], [cellRing(4, 4)]]}

/**
 * Time slices of one partition. In slice `t` cell `k` is held by `h${(k + shift) % 4}` where the
 * shift moves for a few cells only, so most regions of a slice are those of the slice before it.
 * From the third slice on, the first and the last cell are one region.
 */
function slices(count = 8) {
  return Array.from({length: count}, (_, t) => {
    const regions = []
    for (let k = 0; k < SIZE * SIZE; k++) {
      if (t >= 2 && (k === 0 || k === SIZE * SIZE - 1)) continue
      const holder = `h${(k + (k % 6 === t % 6 ? t : 0)) % 4}`
      regions.push({id: `cell-${k}`, name: {en: `Cell ${k}`, zh: `格 ${k}`}, properties: {holder, tier: k % 3}, claims: k % 4 ? [] : ['c:survey'], geometry: cellShapes[k]})
    }
    if (t >= 2) regions.push({id: 'pair', name: {en: 'Pair'}, properties: {holder: 'h9', tier: 0}, claims: [], geometry: pairShape})
    return {id: `slice-${t}`, title: {en: `Slice ${t}`}, claims: [], time: {older: 1000 - t * 100, younger: 900 - t * 100, basis: 'fictional' as const}, regions}
  })
}
const headerOf = (bytes: Uint8Array<ArrayBufferLike>) => {
  let at = 6, length = 0, shift = 0
  for (;;) {const b = bytes[at++]; length += (b & 0x7f) * 2 ** shift; shift += 7; if (b < 0x80) break}
  return {start: at, length, json: JSON.parse(new TextDecoder().decode(bytes.subarray(at, at + length)))}
}
/** The file with another header: the bytes after the header are kept. */
function withHeader(bytes: Uint8Array<ArrayBufferLike>, change: (header: {records?: unknown[]; shapes: unknown; layers: {regions: unknown}[]}) => void) {
  const {start, length, json} = headerOf(bytes)
  const text = new TextEncoder().encode(JSON.stringify(change(json) ?? json))
  const size = []
  for (let v = text.length; ;) {if (v >= 0x80) {size.push((v & 0x7f) | 0x80); v >>>= 7} else {size.push(v); break}}
  return Uint8Array.from([...bytes.subarray(0, 6), ...size, ...text, ...bytes.subarray(start + length)])
}

describe('region encoding with records and shapes stored once', () => {
  const layers = slices()
  const json = JSON.stringify(layers)
  const regionCount = layers.reduce((n, layer) => n + layer.regions.length, 0)

  test('time slices are written in the shared form and come back the same', () => {
    const bytes = encodeRegionLayers(layers)
    expect(JSON.stringify(layers)).toBe(json)
    expect(bytes[4]).toBe(2)
    const header = headerOf(bytes).json
    expect(header.format).toBe(SHARED_REGION_ENCODING_FORMAT)
    expect(SHARED_REGION_ENCODING_FORMAT).toBe('orbcraft.regions/v2')
    // 25 cells and the pair are the shapes; a record is a cell under one holder.
    expect(header.shapes).toBe(SIZE * SIZE + 1)
    expect(header.records.length).toBeLessThan(regionCount / 2)
    expect(header.records.length).toBeGreaterThan(SIZE * SIZE)
    expect(header.layers.map((layer: {regions: number}) => layer.regions)).toEqual(layers.map(layer => layer.regions.length))
    expect(JSON.stringify(decodeRegionLayers(bytes))).toBe(json)
    // The same input gives the same bytes.
    expect(Buffer.from(encodeRegionLayers(layers)).equals(Buffer.from(bytes))).toBe(true)
  })

  test('the shared form is chosen when a record or a shape repeats, and either can be asked for', () => {
    const auto = encodeRegionLayers(layers), plain = encodeRegionLayers(layers, {version: 1}), shared = encodeRegionLayers(layers, {version: 2})
    expect(plain[4]).toBe(1)
    expect(headerOf(plain).json.format).toBe(REGION_ENCODING_FORMAT)
    expect(JSON.stringify(decodeRegionLayers(plain))).toBe(json)
    expect(Buffer.from(shared).equals(Buffer.from(auto))).toBe(true)
    expect(shared.length).toBeLessThan(plain.length / 2)
    // Nothing repeats in one slice: it is written as before, unless the shared form is asked for.
    const one = encodeRegionLayers(layers[3]), oneShared = encodeRegionLayers(layers[3], {version: 2})
    expect(one[4]).toBe(1)
    expect(Buffer.from(one).equals(Buffer.from(encodeRegionLayers(layers[3], {version: 1})))).toBe(true)
    expect(oneShared[4]).toBe(2)
    expect(JSON.stringify(decodeRegionLayers(oneShared))).toBe(JSON.stringify([layers[3]]))
    expect(JSON.stringify(decodeRegionLayers(one))).toBe(JSON.stringify([layers[3]]))
    // One shape under two records, and one record under two shapes, are repeats too.
    const cell = layers[0].regions[6], other = layers[0].regions[7]
    const renamed = [{id: 'a', title: {en: 'A'}, claims: [], regions: [cell]}, {id: 'b', title: {en: 'B'}, claims: [], regions: [{...cell, id: 'cell-6-later'}]}]
    const moved = [{id: 'a', title: {en: 'A'}, claims: [], regions: [cell]}, {id: 'b', title: {en: 'B'}, claims: [], regions: [{...cell, geometry: other.geometry}]}]
    const apart = [{id: 'a', title: {en: 'A'}, claims: [], regions: [cell]}, {id: 'b', title: {en: 'B'}, claims: [], regions: [other]}]
    expect([renamed, moved, apart].map(input => encodeRegionLayers(input)[4])).toEqual([2, 2, 1])
    for (const input of [renamed, moved, apart]) expect(JSON.stringify(decodeRegionLayers(encodeRegionLayers(input)))).toBe(JSON.stringify(input))
    expect(() => encodeRegionLayers(layers, {version: 3})).toThrow(RangeError)
    expect(decodeRegionLayers(encodeRegionLayers([], {version: 2}))).toEqual([])
    expect(encodeRegionLayers([])[4]).toBe(1)
  })

  test('decoded slices share the geometry of a shape and the fields of a record, not the regions', () => {
    const decoded = decodeRegionLayers(encodeRegionLayers(layers))
    const all = decoded.flatMap(layer => layer.regions)
    expect(all.length).toBe(regionCount)
    expect(new Set(all).size).toBe(regionCount)
    expect(new Set(all.map(region => region.geometry)).size).toBe(SIZE * SIZE + 1)
    const find = (t: number, id: string) => decoded[t].regions.find(region => region.id === id) as (import('../../src/content/types').Region & {properties: {holder: string}}) | undefined
    // Cell 7 keeps its holder from slice 2 to slice 6, and changes it in slice 7 only (7 % 6 === 1 % 6).
    expect(find(2, 'cell-7')).not.toBe(find(6, 'cell-7'))
    expect(find(2, 'cell-7')!.geometry).toBe(find(6, 'cell-7')!.geometry)
    expect(find(2, 'cell-7')!.properties).toBe(find(6, 'cell-7')!.properties)
    expect(find(2, 'cell-7')!.name).toBe(find(6, 'cell-7')!.name)
    expect(find(7, 'cell-7')!.geometry).toBe(find(6, 'cell-7')!.geometry)
    expect(find(7, 'cell-7')!.properties).not.toBe(find(6, 'cell-7')!.properties)
    expect(find(7, 'cell-7')!.properties.holder).not.toBe(find(6, 'cell-7')!.properties.holder)
    expect(find(4, 'pair')!.geometry.type).toBe('MultiPolygon')
    // The plain form gives every region its own geometry, as it always did.
    const separate = decodeRegionLayers(encodeRegionLayers(layers, {version: 1})).flatMap(layer => layer.regions)
    expect(new Set(separate.map(region => region.geometry)).size).toBe(regionCount)
  })

  test('the topology of either form is the same, and its layers share geometry by shape', () => {
    const topology = buildRegionTopology(layers)
    const plain = decodeRegionTopology(encodeRegionTopology(topology, {version: 1})).topology
    const shared = decodeRegionTopology(encodeRegionTopology(topology)).topology
    expect(shared).toEqual(plain)
    expect(JSON.stringify(shared.layers)).toBe(JSON.stringify(topology.layers))
    const regions = shared.layers.flatMap(layer => layer.regions)
    expect(new Set(regions).size).toBe(regionCount)
    expect(new Set(regions.map(region => region.arcs)).size).toBe(SIZE * SIZE + 1)
    const back = topologyToLayers(shared)
    expect(JSON.stringify(back)).toBe(json)
    expect(new Set(back.flatMap(layer => layer.regions.map(region => region.geometry))).size).toBe(SIZE * SIZE + 1)
    // A topology that shares nothing gives every region its own geometry.
    expect(new Set(topologyToLayers(topology).flatMap(layer => layer.regions.map(region => region.geometry))).size).toBe(regionCount)
    // One list of arcs under two geometry types is two geometries.
    const twice = {...topology, layers: [{...topology.layers[0], regions: [topology.layers[0].regions[0], {...topology.layers[0].regions[0], id: 'as-multi', type: 'MultiPolygon' as const}]}]}
    expect(topologyToLayers(twice)[0].regions.map(region => region.geometry.type)).toEqual(['Polygon', 'MultiPolygon'])
  })

  test('levels of detail and fewer decimal places work in the shared form', () => {
    const topology = buildRegionTopology(layers, {ringStarts: false})
    const detail = rankRegionTopology(topology, [0.05, 0.2])
    const bytes = encodeRegionTopology(topology, {detail})
    expect(bytes[4]).toBe(2)
    const decoded = decodeRegionTopology(bytes)
    expect(decoded.detail!.tolerances).toEqual(detail.tolerances)
    expect(decoded.detail!.stats).toEqual(detail.stats)
    expect(decoded.detail!.ranks.every((rank, a) => rank.length === detail.ranks[a].length && rank.every((r, k) => r === detail.ranks[a][k]))).toBe(true)
    expect(decoded.topology.arcs.every((xy, a) => xy.length === topology.arcs[a].length && xy.every((v, k) => v === topology.arcs[a][k]))).toBe(true)
    for (const level of [0, 1, 2]) {
      expect(JSON.stringify(topologyToLayers(topologyAtLevel(decoded.topology, decoded.detail!, level)))).toBe(JSON.stringify(topologyToLayers(topologyAtLevel(topology, detail, level))))
    }
    const rounded = encodeRegionLayers(layers, {digits: 2})
    expect(rounded[4]).toBe(2)
    expect(rounded.length).toBeLessThan(encodeRegionLayers(layers).length)
    const out = decodeRegionLayers(rounded)
    for (const layer of out) expect(checkRegionTopology(layer)).toEqual([])
    let worst = 0
    out.forEach((layer, t) => layer.regions.forEach((region, i) => {
      const a = region.geometry.type === 'Polygon' ? region.geometry.coordinates[0] : region.geometry.coordinates[0][0]
      const b = layers[t].regions[i].geometry.type === 'Polygon' ? layers[t].regions[i].geometry.coordinates[0] : layers[t].regions[i].geometry.coordinates[0][0]
      expect(a.length).toBe(b.length)
      for (let k = 0; k < a.length; k++) worst = Math.max(worst, Math.abs(a[k][0] - b[k][0]), Math.abs(a[k][1] - b[k][1]))
    }))
    expect(worst).toBeGreaterThan(0)
    expect(worst).toBeLessThanOrEqual(0.005 * 1.0001)
  })

  test('layers keep their key order, and odd shapes keep their geometry type', () => {
    const tri = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x, y + s], [x, y]]
    const odd = ['first', 'second'].map(id => ({id, regions: [
      {id: 'third', name: {en: 'Third'}, geometry: {type: 'Polygon' as const, coordinates: [tri(1 / 3, 2 / 3, 1 / 7)]}},
      {id: 'single', name: {en: 'Single'}, attributes: {n: 1, tags: ['a', 'b']}, geometry: {type: 'MultiPolygon' as const, coordinates: [[tri(5, 5, 1), [[5.2, 5.2], [5.4, 5.2], [5.2, 5.4], [5.2, 5.2]]]]}},
      {id: 'none', name: {en: 'None'}, geometry: {type: 'Polygon' as const, coordinates: []}},
      {id: 'nothing', name: {en: 'Nothing'}, geometry: {type: 'MultiPolygon' as const, coordinates: []}}],
    title: {en: 'Odd', zh: '怪'}, claims: [], frame: 'plane' as const, time: {older: 100, younger: 0, basis: 'fictional' as const}}))
    const bytes = encodeRegionLayers(odd)
    expect(bytes[4]).toBe(2)
    expect(headerOf(bytes).json.shapes).toBe(4)
    expect(JSON.stringify(decodeRegionLayers(bytes))).toBe(JSON.stringify(odd))
    expect(JSON.stringify(decodeRegionLayers(encodeRegionLayers(odd, {version: 1})))).toBe(JSON.stringify(odd))
    expect(Object.keys(decodeRegionLayers(bytes)[1])).toEqual(['id', 'regions', 'title', 'claims', 'frame', 'time'])
  })

  test('damaged and unknown input is refused', () => {
    const bytes = encodeRegionLayers(layers)
    for (const cut of [5, 6, 40, bytes.length >> 2, bytes.length >> 1, bytes.length - 40, bytes.length - 1]) {
      expect(() => decodeRegionLayers(bytes.subarray(0, cut))).toThrow()
      expect(() => decodeRegionTopology(bytes.subarray(0, cut))).toThrow()
    }
    const versioned = (version: number) => {const copy = bytes.slice(); copy[4] = version; return copy}
    expect(() => decodeRegionLayers(versioned(3))).toThrow('unsupported region encoding version 3')
    expect(() => decodeRegionLayers(versioned(0))).toThrow('unsupported region encoding version 0')
    // A shared file marked as plain, and a plain file marked as shared: the header says otherwise.
    expect(() => decodeRegionLayers(versioned(1))).toThrow('unsupported region encoding')
    const plain = encodeRegionLayers(layers, {version: 1}), marked = plain.slice()
    marked[4] = 2
    expect(() => decodeRegionLayers(marked)).toThrow('unsupported region encoding')
    // A region that names a record or a shape the file does not hold.
    expect(() => decodeRegionLayers(withHeader(bytes, header => {header.records!.pop()}))).toThrow('damaged')
    expect(() => decodeRegionTopology(withHeader(bytes, header => {delete header.records}))).toThrow('damaged')
    expect(() => decodeRegionLayers(withHeader(bytes, header => {header.shapes = 'many'}))).toThrow('damaged')
    expect(() => decodeRegionLayers(withHeader(bytes, header => {header.layers[0].regions = [1, 2]}))).toThrow('damaged')
    expect(() => decodeRegionLayers(withHeader(bytes, header => {header.layers[0].regions = 1e9}))).toThrow('truncated')
    expect(() => decodeRegionLayers(withHeader(bytes, header => {header.shapes = 1e12}))).toThrow('damaged')
    // The header rewritten without a change still decodes: the helper is sound.
    expect(JSON.stringify(decodeRegionLayers(withHeader(bytes, () => undefined)))).toBe(json)
  })
})
