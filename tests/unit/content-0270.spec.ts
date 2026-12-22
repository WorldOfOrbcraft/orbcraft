import {platformDigest} from './platformDigest'
import {createHash} from 'node:crypto'
import {describe, expect, test} from 'bun:test'
import type {Position} from '../../src/core/geojson'
import {seedPartition, type SeedPartitionOptions} from '../../src/content/seeds.ts'
import {outlineWorldPack, worldPacks} from '../../src/worlds/index.ts'
import {decodeRegionLayers, encodeRegionLayers, sameRegionLayers, type RegionLayer} from '../../src/content/index.ts'

// 0.27.0 lib-content (docs/content-0270.md): canonical ring starts for seedPartition (`ringStart: 'lowest-left'`).

const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const layer = {id: 'test', title: {en: 'Test'}, claims: []}
const polygonsOf = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
const rotate = (ring: number[][], k: number) => {const open = ring.slice(0, -1), out = [...open.slice(k), ...open.slice(0, k)]; return [...out, out[0]]}

/** A ragged land with a lake and an island in it, two islands offshore, in a box of water. */
function plane(random: () => number): SeedPartitionOptions {
  const land = Array.from({length: 60}, (_, k) => {const a = k / 60 * 2 * Math.PI, r = 8 + 2 * Math.sin(3 * a) + random() * 0.6; return [10 + r * Math.cos(a), 9 + 0.7 * r * Math.sin(a)]})
  land.push(land[0])
  const lake = [[9, 8], [12, 8], [12.5, 10], [10, 11], [9, 8]].reverse()
  const isles = [[[24, 3], [27, 3.5], [25, 6], [24, 3]], [[-4, 14], [-2, 14], [-3, 16], [-4, 14]]]
  const box = [[-8, -6], [30, -6], [30, 22], [-8, 22], [-8, -6]]
  return {
    surface: 'plane', layer,
    masks: [
      {id: 'land', kind: 'land', geometry: {type: 'MultiPolygon', coordinates: [[land, lake], ...isles.map(r => [r])]}},
      {id: 'water', kind: 'water', geometry: {type: 'Polygon', coordinates: [box, [...land].reverse(), ...isles.map(r => [...r].reverse())]}},
    ],
    seeds: [
      ...Array.from({length: 40}, (_, i) => ({id: `l${i}`, point: [-6 + random() * 34, -4 + random() * 24] as [number, number], mask: 'land', region: `land-${i % 14}`})),
      ...Array.from({length: 10}, (_, i) => ({id: `w${i}`, point: [-6 + random() * 34, -4 + random() * 24] as [number, number], mask: 'water', region: `sea-${i % 6}`})),
    ],
  }
}
function sphere(random: () => number): SeedPartitionOptions {
  const point = (): [number, number] => [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI]
  const continent = [[-30, -20], [40, -25], [50, 30], [0, 45], [-40, 20], [-30, -20]]
  const east = [[150, -10], [180, -10], [180, 20], [150, 20], [150, -10]], west = [[-180, -10], [-160, -10], [-160, 20], [-180, 20], [-180, -10]]
  return {
    surface: 'sphere', layer: {...layer, frame: 'globe'},
    masks: [
      {id: 'land', kind: 'land', geometry: {type: 'MultiPolygon', coordinates: [[continent], [east], [west]]}},
      {id: 'water', kind: 'water', geometry: {type: 'Polygon', coordinates: [[[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]]]}},
    ],
    seeds: [
      ...Array.from({length: 60}, (_, i) => ({id: `l${i}`, point: point(), mask: 'land', region: `L${i % 25}`})),
      ...Array.from({length: 25}, (_, i) => ({id: `w${i}`, point: point(), mask: 'water'})),
    ],
  }
}

/** Hashes of the output of 0.26.0 (the options without `ringStart`), recorded before the option was added. */
const BASELINE = {plane: platformDigest('1d3f6ed1f87dbff6', '333f91b5be2062cd'), sphere: platformDigest('9da1afb59a2cbe68', 'be2a2fcc2c5e4253')}

describe('ring starts of seedPartition (0.27.0)', () => {
  test('without the option the output is the same bytes as 0.26.0', () => {
    expect(hash(seedPartition(plane(generator(27))).layer)).toBe(BASELINE.plane)
    expect(hash(seedPartition(sphere(generator(27))).layer)).toBe(BASELINE.sphere)
    expect(hash(seedPartition({...plane(generator(27)), ringStart: 'input'}).layer)).toBe(BASELINE.plane)
  })

  for (const [name, make] of [['plane', plane], ['sphere', sphere]] as const) {
    test(`${name}: with 'lowest-left' every ring starts at its lowest-left vertex, holes in order of their starts, the same rings otherwise`, () => {
      const options = make(generator(27))
      const plain = seedPartition(options).layer, canonical = seedPartition({...options, ringStart: 'lowest-left'}).layer
      expect(canonical.regions.map(r => r.id)).toEqual(plain.regions.map(r => r.id))
      let rings = 0, holes = 0
      for (const region of canonical.regions) for (const polygon of polygonsOf(region.geometry)) polygon.forEach((ring, k) => {
        rings++
        const open = ring.slice(0, -1)
        for (const p of open) expect(p[0] > ring[0][0] || (p[0] === ring[0][0] && p[1] >= ring[0][1])).toBe(true)
        if (k > 1) expect(ring[0][0] > polygon[k - 1][0][0] || (ring[0][0] === polygon[k - 1][0][0] && ring[0][1] >= polygon[k - 1][0][1])).toBe(true)
        if (k) holes++
      })
      expect(rings).toBeGreaterThan(20)
      if (name === 'plane') expect(holes).toBeGreaterThan(0)
      // Same rings as cycles, same direction: only the starts (and the order of the holes) moved.
      expect(sameRegionLayers(canonical, plain)).toBe(true)
      expect(hash(canonical)).not.toBe(hash(plain))
    })
  }

  const turnedMasks = (options: SeedPartitionOptions): SeedPartitionOptions => ({...options, masks: options.masks.map(mask => {
    const g = mask.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon
    const turn = (polygon: Position[][]) => polygon.map((ring, k) => rotate(ring as number[][], 3 + k))
    return {...mask, geometry: g.type === 'Polygon' ? {...g, coordinates: turn(g.coordinates)} : {...g, coordinates: g.coordinates.map(turn)}}
  })})

  test('the rings do not depend on where the mask rings start', () => {
    const options = plane(generator(27)), turned = turnedMasks(options)
    const geometries = (o: SeedPartitionOptions, ringStart: 'input' | 'lowest-left') => hash(seedPartition({...o, ringStart}).layer.regions.map(r => r.geometry))
    expect(geometries(turned, 'input')).not.toBe(geometries(options, 'input'))
    expect(geometries(turned, 'lowest-left')).toBe(geometries(options, 'lowest-left'))
  })

  test('encoded, the bytes are those of the same partition made from other ring starts, and decoded the rings are the same', () => {
    const options = plane(generator(27)), turned = turnedMasks(options)
    const a = seedPartition({...options, ringStart: 'lowest-left'}).layer, b = seedPartition({...turned, ringStart: 'lowest-left'}).layer
    const bytes = encodeRegionLayers(a)
    expect(Buffer.from(encodeRegionLayers(b)).equals(Buffer.from(bytes))).toBe(true)
    expect(sameRegionLayers(decodeRegionLayers(bytes), [a])).toBe(true)
    // Without the option the islands' arcs follow where their rings start, and the bytes differ.
    const plain = (o: SeedPartitionOptions) => Buffer.from(encodeRegionLayers(seedPartition(o).layer))
    expect(plain(turned).equals(plain(options))).toBe(false)
  })

  test('an unknown ringStart is refused', () => {
    expect(() => seedPartition({...plane(generator(27)), ringStart: 'first' as never})).toThrow(RangeError)
  })
})

describe('world packs from outlines (0.27.0)', () => {
  const regions = [{id: 'a', label: 'A', position: [10, 10] as [number, number], outline: [[0, 0], [20, 0], [20, 20], [0, 20]] as [number, number][]}]
  const options = {id: 'p', title: 'P', description: 'd', referenceUrls: [], seed: 5, radiusM: 1_000_000, regions}

  test('land inside the outline, sea outside, the stated radius, two layers, nothing shared between creates', () => {
    const project = outlineWorldPack(options).create(), {terrain} = project
    expect(project.planet.radiusM).toBe(1_000_000)
    expect(project.layers.map(l => l.id)).toEqual(['continental-outlines', 'places'])
    const at = (lon: number, lat: number) => terrain.values[Math.round((90 - lat) / 180 * (terrain.height - 1)) * terrain.width + Math.round((lon + 180) / 360 * (terrain.width - 1))]
    expect(at(10, 10)).toBeGreaterThan(0)
    expect(at(100, -40)).toBeLessThan(0)
    expect(JSON.stringify(outlineWorldPack(options).create())).toBe(JSON.stringify(project))
    expect(regions[0].outline.length).toBe(4)
  })

  test('colours are the editor defaults unless given', () => {
    const plain = outlineWorldPack(options).create().layers[0].features[0], coloured = outlineWorldPack({...options, stroke: '#111', fill: '#22222280'}).create().layers[0].features[0]
    expect(plain.stroke).toBe('#e9b974')
    expect([coloured.stroke, coloured.fill]).toEqual(['#111', '#22222280'])
  })

  test('the library holds only original packs', () => {
    expect(worldPacks.map(p => p.id).slice(0, 2)).toEqual(['pelagos', 'two-seas'])
    expect(JSON.stringify(worldPacks.slice(0, 2).map(p => p.create()))).not.toMatch(/azeroth|warhammer|warcraft/i)
  })
})
