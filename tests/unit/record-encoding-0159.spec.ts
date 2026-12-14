import {describe, expect, test} from 'bun:test'
import {geoArea, geoBounds, geoLength} from 'd3-geo'
import {
  decodeRecordLayers, decodeRecords, encodeRecordLayers, encodeRecords, encodeRegionLayers, RECORD_ENCODING_FORMAT,
} from '../../src/content/index.ts'

// 0.15.9 lib-content (docs/content-0159.md, backlog #9): records that are not a partition, in the shapes Stellaris
// sends from its detail Worker (src/detailTransfer.ts there): lanes as LineString features with {from, to}, special
// regions that overlap the districts and each other and reuse a district's geometry object, and system points.

/** A small deterministic generator, so the records are the same on every run. */
function random(seed: number) {
  return () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32}
}
function galaxy() {
  const next = random(7)
  const systems = Array.from({length: 60}, (_, i) => ({id: `s${i}`, type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: [next() * 2 - 1, next() * 2 - 1]},
    properties: {name: {en: `System ${i}`, zh: `星系 ${i}`}, district: `d${i % 6}`}}))
  // Refined lanes: many points between two systems, starting and ending on the system's own point array (shared, as in Stellaris).
  const lanes = Array.from({length: 80}, (_, i) => {
    const a = systems[i % 60], b = systems[(i * 7 + 3) % 60], line = [a.geometry.coordinates]
    for (let k = 1; k < 30; k++) {
      const t = k / 30, [ax, ay] = a.geometry.coordinates, [bx, by] = b.geometry.coordinates
      line.push([ax + (bx - ax) * t + (next() - 0.5) * 1e-3, ay + (by - ay) * t + (next() - 0.5) * 1e-3])
    }
    line.push(b.geometry.coordinates)
    return {id: `lane-${i}`, type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: line}, properties: {from: a.id, to: b.id}}
  })
  const blob = (cx: number, cy: number, r: number, n: number) => {
    const ring = Array.from({length: n}, (_, k) => {
      const a = (k / n) * 2 * Math.PI, s = r * (0.8 + next() * 0.4)
      return [cx + s * Math.cos(a), cy + s * Math.sin(a)]
    })
    ring.push(ring[0])
    return ring
  }
  const districts = Array.from({length: 6}, (_, i) => ({type: 'Polygon' as const, coordinates: [blob(Math.cos(i), Math.sin(i), 0.4, 200)]}))
  // Overlapping specials: two reuse a district's geometry object, one is a MultiPolygon with a hole, one overlaps two districts.
  const specials: import('../../src/content/types').RegionLayer = {id: 'specials', title: {en: 'Special regions', zh: '特殊区域'}, claims: ['detail/galaxy-rules'], frame: 'galaxy' as const, regions: [
    {id: 'nebula', name: {en: 'Nebula'}, kind: 'space' as const, attributes: {district: 'd1'}, claims: [], geometry: districts[1]},
    {id: 'shroud', name: {en: 'Shroud'}, attributes: {district: 'd1', danger: 3}, geometry: districts[1]},
    {id: 'rift', name: {en: 'Rift', zh: '裂隙'}, geometry: {type: 'MultiPolygon' as const, coordinates: [[blob(0, 0, 0.9, 120), blob(0, 0, 0.3, 40).reverse()], [blob(1.5, 1.5, 0.2, 30)]]}},
    {id: 'empty', name: {en: 'Empty'}, geometry: {type: 'Polygon' as const, coordinates: []}},
  ]}
  return {systems, lanes, districts, specials}
}
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child)}
  return value
}
/** Every position of a geometry, in order. */
function positions(geometry: {coordinates: unknown} | null): number[][] {
  if (!geometry) return []
  const out: number[][] = []
  const walk = (value: unknown) => {
    if (!Array.isArray(value)) throw new TypeError('Expected coordinate array')
    if (typeof value[0] === 'number') out.push(value)
    else for (const item of value) walk(item)
  }
  walk(geometry.coordinates)
  return out
}

describe('records that are not a partition', () => {
  const {systems, lanes, specials} = galaxy()
  const records = [...systems, ...lanes]
  deepFreeze(records); deepFreeze(specials)
  const json = JSON.stringify(records)

  test('come back equal, every coordinate exactly, with the input unchanged', () => {
    const bytes = encodeRecords(records)
    expect(JSON.stringify(records)).toBe(json)
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('ORBR')
    const back = decodeRecords(bytes)
    expect(back).toEqual(records)
    expect(JSON.stringify(back)).toBe(json)
    // Bit for bit, not only to JSON's printing.
    back.forEach((record, i) => positions(record.geometry).forEach((p, k) => {
      const q = positions(records[i].geometry)[k]
      expect(Object.is(p[0], q[0]) && Object.is(p[1], q[1])).toBe(true)
    }))
    // Random fractions take 64-bit numbers: still less than half the JSON.
    expect(bytes.length).toBeLessThan(new TextEncoder().encode(json).length / 2)
  })

  test('with fewer places every coordinate is within half a unit of the last place kept', () => {
    for (const digits of [0, 2, 4, 6, 9]) {
      const bytes = encodeRecords(records, {digits}), back = decodeRecords(bytes)
      const bound = 0.5 * 10 ** -digits * (1 + 1e-9)
      let worst = 0, count = 0
      back.forEach((record, i) => {
        const a = positions(record.geometry), b = positions(records[i].geometry)
        // No point is dropped, even where two round to the same place.
        expect(a.length).toBe(b.length)
        for (let k = 0; k < a.length; k++) {worst = Math.max(worst, Math.abs(a[k][0] - b[k][0]), Math.abs(a[k][1] - b[k][1])); count++}
        expect(record.properties).toEqual(records[i].properties)
      })
      expect(count).toBe(60 + 80 * 31)
      expect(worst).toBeGreaterThan(0)
      expect(worst).toBeLessThanOrEqual(bound)
    }
    // Measured: JSON 124,308 B; exact 54,950 B (64-bit numbers); 6 places (about 0.1 m in degrees on Earth's radius) 28,477 B.
    const six = encodeRecords(records, {digits: 6}).length
    expect(six).toBeLessThan(new TextEncoder().encode(json).length / 4)
    expect(six).toBeLessThan(encodeRecords(records).length * 0.6)
  })

  test('coordinates written with few places are found exact without being asked', () => {
    const round = records.map(record => ({...record, geometry: {type: record.geometry.type,
      coordinates: JSON.parse(JSON.stringify(record.geometry.coordinates), (_k, v) => typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)}}))
    const bytes = encodeRecords(round)
    expect(JSON.stringify(decodeRecords(bytes))).toBe(JSON.stringify(round))
    // The same bytes as 5 places asked for, but for the header's "exact": true.
    expect(bytes.length).toBe(encodeRecords(round, {digits: 5}).length - 1)
    expect(bytes.length).toBeLessThan(encodeRecords(records).length / 2)
  })

  test('overlapping region layers keep every field, and a geometry held twice is one object again', () => {
    const second = {...specials, id: 'specials-2', time: {older: 10, younger: 0, basis: 'fictional' as const}, regions: specials.regions.slice(0, 2)}
    const bytes = encodeRecordLayers([specials, second])
    const back = decodeRecordLayers(bytes)
    expect(back).toEqual([specials, second])
    expect(JSON.stringify(back)).toBe(JSON.stringify([specials, second]))
    // nebula and shroud held districts[1] in both layers: four regions, one decoded geometry.
    expect(back[0].regions[0].geometry).toBe(back[0].regions[1].geometry)
    expect(back[1].regions[0].geometry).toBe(back[0].regions[0].geometry)
    expect(back[0].regions[0]).not.toBe(back[1].regions[0])
    // A single layer, too; decodeRecords gives the regions of every layer in order.
    expect(decodeRecordLayers(encodeRecordLayers(specials))).toEqual([specials])
    expect(decodeRecords(bytes).map(region => region.id)).toEqual(['nebula', 'shroud', 'rift', 'empty', 'nebula', 'shroud'])
    expect(() => decodeRecordLayers(encodeRecords(records))).toThrow('no layers')
    // A partition encoding needs shared edges; these regions overlap, and the records form is what fits them.
    expect(bytes.length).toBeLessThan(new TextEncoder().encode(JSON.stringify([specials, second])).length)
  })

  test('decoded geometry is GeoJSON that d3-geo (under featurePaths and drawRegions) measures as the input', () => {
    const back = decodeRecords<typeof records[number]>(encodeRecords(records))
    back.forEach((record, i) => {
      expect(geoBounds(record)).toEqual(geoBounds(records[i]))
      if (record.geometry!.type === 'LineString') expect(geoLength(record)).toBe(geoLength(records[i]))
    })
    const layers = decodeRecordLayers(encodeRecordLayers(specials))
    layers[0].regions.forEach((region, i) => expect(geoArea(region.geometry)).toBe(geoArea(specials.regions[i].geometry)))
  })

  test('the bytes own their buffer and cross a transfer without a copy', () => {
    const bytes = encodeRecords(records, {digits: 6})
    expect(bytes.byteOffset).toBe(0)
    expect(bytes.buffer.byteLength).toBe(bytes.length)
    const length = bytes.length
    // What postMessage(bytes, [bytes.buffer]) does: the buffer moves and the sender's view is emptied.
    const moved = structuredClone(bytes.buffer, {transfer: [bytes.buffer]})
    expect(bytes.length).toBe(0)
    expect(moved.byteLength).toBe(length)
    // The receiver decodes the ArrayBuffer, or any view of it.
    expect(decodeRecords(moved)).toEqual(decodeRecords(new Uint8Array(moved)))
    const padded = new Uint8Array(length + 16)
    padded.set(new Uint8Array(moved), 8)
    expect(decodeRecords(padded.subarray(8, 8 + length))).toEqual(decodeRecords(moved))
    expect(decodeRecords(new DataView(padded.buffer, 8, length))).toEqual(decodeRecords(moved))
    // Raw 64-bit numbers at an offset that is not a multiple of 8.
    const raw = encodeRecords(records), shifted = new Uint8Array(raw.length + 3)
    shifted.set(raw, 3)
    expect(decodeRecords(shifted.subarray(3))).toEqual(records)
  })
})

describe('every geometry type, elevations and odd records', () => {
  test('points, lines and polygons in two and three numbers, null geometry and empty lists', () => {
    const records = [
      {id: 'p', geometry: {type: 'Point' as const, coordinates: [12.5, -45.25]}, properties: {a: 1}},
      {id: 'p3', geometry: {type: 'Point' as const, coordinates: [1, 2, 8848.86]}},
      {id: 'mp', geometry: {type: 'MultiPoint' as const, coordinates: [[0, 0], [1, 1], [0, 0]]}},
      {id: 'mp0', geometry: {type: 'MultiPoint' as const, coordinates: []}},
      {id: 'l3', geometry: {type: 'LineString' as const, coordinates: [[0, 0, -10994], [10, 10, 0], [20, 0, 4807.5]]}},
      {id: 'ml', geometry: {type: 'MultiLineString' as const, coordinates: [[[179.5, 1], [-179.5, 1]], [], [[0, 90], [0, -90]]]}},
      {geometry: null, id: 'none', properties: null},
      {id: 'poly', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]], [[0.1, 0.1], [0.1, 0.2], [0.2, 0.1], [0.1, 0.1]]]}},
      {id: 'mpoly', geometry: {type: 'MultiPolygon' as const, coordinates: [[[[0, 0], [1, 0], [0, 1], [0, 0]]], []]}},
      {id: 'mpoly0', geometry: {type: 'MultiPolygon' as const, coordinates: []}},
    ]
    deepFreeze(records)
    const bytes = encodeRecords(records)
    const back = decodeRecords(bytes)
    expect(back).toEqual(records)
    // Key order is kept, geometry where it was.
    expect(JSON.stringify(back)).toBe(JSON.stringify(records))
    expect(decodeRecords(encodeRecords([]))).toEqual([])
    // Elevations in metres are rounded like the other numbers.
    const rounded = decodeRecords(encodeRecords(records, {digits: 0}))
    expect(rounded[1].geometry!.coordinates).toEqual([1, 2, 8849])
    expect(rounded[4].geometry!.coordinates[2]).toEqual([20, 0, 4808])
  })

  test('irrational coordinates take 64-bit numbers and come back exactly', () => {
    const records = [{id: 'x', geometry: {type: 'LineString' as const, coordinates: [[Math.PI, Math.E], [-Math.SQRT2, 1 / 3], [Number.MIN_VALUE, -0]]}}]
    const bytes = encodeRecords(records)
    expect(bytes[5] & 1).toBe(1)
    const back = decodeRecords<typeof records[number]>(bytes)[0].geometry.coordinates
    records[0].geometry.coordinates.forEach((p, k) => {expect(Object.is(back[k][0], p[0])).toBe(true); expect(Object.is(back[k][1], p[1])).toBe(true)})
  })

  test('refuses what it cannot keep, and damaged or other files', () => {
    const encodeInvalid = (input: unknown[]) => Reflect.apply(encodeRecords, undefined, [input])
    expect(() => encodeInvalid([{id: 'c', geometry: {type: 'GeometryCollection' as const, geometries: []}}])).toThrow('GeometryCollection')
    expect(() => encodeInvalid([{id: 'b', geometry: {type: 'Point' as const, coordinates: [0, 0], bbox: [0, 0, 0, 0]}}])).toThrow('bbox')
    expect(() => encodeInvalid([{id: 'm', geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1, 1]]}}])).toThrow('same number')
    expect(() => encodeInvalid([{id: 'n'}])).toThrow('geometry')
    expect(() => encodeRecords([], {digits: 16})).toThrow('digits')
    expect(() => encodeRecords([{id: 'big', geometry: {type: 'Point' as const, coordinates: [1e40, 0]}}], {digits: 2})).toThrow('too large')
    expect(() => encodeRecords([{id: 'nan', geometry: {type: 'Point' as const, coordinates: [NaN, 0]}}], {digits: 2})).toThrow('too large')
    // NaN and infinities survive as 64-bit numbers when no places are asked for.
    expect(decodeRecords(encodeRecords([{id: 'inf', geometry: {type: 'Point' as const, coordinates: [Infinity, NaN]}}]))[0].geometry!.coordinates).toEqual([Infinity, NaN])
    const bytes = encodeRecords([{id: 'l', geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1], [2, 2]]}}], {digits: 3})
    expect(() => decodeRecords(bytes.subarray(0, bytes.length - 2))).toThrow('truncated')
    expect(() => decodeRecords(encodeRegionLayers({id: 'r', title: {en: 'R'}, claims: [], regions: []}))).toThrow('not encoded records')
    const other = bytes.slice(); other[4] = 9
    expect(() => decodeRecords(other)).toThrow('version 9')
    expect(RECORD_ENCODING_FORMAT).toBe('orbcraft.records/v1')
  })
})
