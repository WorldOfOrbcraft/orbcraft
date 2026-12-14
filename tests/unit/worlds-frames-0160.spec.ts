import {describe, expect, test} from 'bun:test'
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoGnomonic, geoOrthographic, geoStereographic} from 'd3-geo'
import {frameAncestry, frameConverter, frameToParent, parentToFrame} from '../../src/content/frames.ts'
import {defineWorld, coreProfile} from '../../src/content/index.ts'
import {sphereDestination} from '../../src/geodesy/index.ts'

// 0.16.0 lib-worlds (docs/worlds-0160.md, #75): nested frames. The Toril atlas's three frames (toril-atlas
// src/world/frames.ts, read 2026-12-12) with the Faerûn plane declared as a link, against the site's own
// faerunToToril; the five azimuthal links against d3's projections; affine links and bodies; chains of frames.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const R = 6_371_008.8, MILE = 1609.344, UNIT = 100 * MILE, ANCHOR: [number, number] = [6.5, -4.5], ON_TORIL: [number, number] = [0, 40]
const frames = [
  {id: 'realmspace', label: {en: 'Realmspace'}, shape: 'plane' as const, unit: 'orbit rank' as const, nature: 'illustrative' as const, extent: [-9, -9, 9, 9] as [number, number, number, number]},
  {id: 'toril', label: {en: 'Toril'}, shape: 'sphere' as const, radiusM: R, nature: 'editorial' as const, parent: {frame: 'realmspace' as const, position: [0, 3] as [number, number]}},
  {id: 'faerun', label: {en: 'Faerûn'}, shape: 'plane' as const, unit: '100 mi' as const, nature: 'editorial' as const, extent: [-11.5, -19, 24.5, 9.5] as [number, number, number, number],
    parent: {frame: 'toril' as const, position: ON_TORIL, link: {kind: 'local-plane' as const, projection: 'azimuthal-equidistant' as const, center: ON_TORIL, origin: ANCHOR, metresPerUnit: UNIT}}},
]
/** The site's faerunToToril without its rounding to 6 decimals. */
function faerunToToril([x, y]: [number, number]) {
  const dx = x - ANCHOR[0], dy = y - ANCHOR[1], distance = Math.hypot(dx, dy) * UNIT
  if (distance === 0) return [ON_TORIL[0], ON_TORIL[1]]
  return sphereDestination(ON_TORIL as [number, number], Math.atan2(dx, dy) * 180 / Math.PI, distance, R)
}

describe('Realmspace → Toril → Faerûn', () => {
  test('the Faerûn plane goes onto Toril as the site places it, and comes back', () => {
    const up = frameConverter(frames, 'faerun', 'toril'), down = frameConverter(frames, 'toril', 'faerun')
    expect(up.path).toEqual(['faerun', 'toril'])
    expect(down.path).toEqual(['toril', 'faerun'])
    let worst = 0, back = 0, points = 0
    for (let x = -11.5; x <= 24.5; x += 0.25) for (let y = -19; y <= 9.5; y += 0.25, points++) {
      const ours = up([x, y]), theirs = faerunToToril([x, y])
      worst = Math.max(worst, Math.abs(ours![0] - theirs[0]), Math.abs(ours![1] - theirs[1]))
      const again = down(ours!)
      back = Math.max(back, Math.abs(again![0] - x), Math.abs(again![1] - y))
    }
    expect(points).toBeGreaterThan(16000)
    expect(worst).toBeLessThan(1e-9)
    expect(back).toBeLessThan(1e-9)
    expect(up(ANCHOR as [number, number])).toEqual(ON_TORIL)
  })
  test('Toril is a body of Realmspace: everything on it goes up to its position, and nothing comes down', () => {
    expect(frameConverter(frames, 'faerun', 'realmspace')([3, 4])).toEqual([0, 3])
    expect(frameConverter(frames, 'toril', 'realmspace')([120, -40])).toEqual([0, 3])
    expect(frameConverter(frames, 'realmspace', 'faerun')([0, 3])).toBeNull()
    expect(frameConverter(frames, 'realmspace', 'faerun').path).toEqual(['realmspace', 'toril', 'faerun'])
    expect(frameAncestry(frames, 'faerun')).toEqual(['faerun', 'toril', 'realmspace'])
  })
  test('a world with linked frames is still a valid world, and inputs are left alone', () => {
    const before = JSON.stringify(frames)
    expect(defineWorld({id: 'toril', title: {en: 'Toril'}, frames, primaryFrame: 'toril', profiles: [coreProfile]}).frames).toBe(frames)
    const p = [1, 2]
    frameConverter(frames, 'faerun', 'toril')(p as [number, number])
    expect(p).toEqual([1, 2])
    expect(JSON.stringify(frames)).toBe(before)
  })
})

describe('local planes against d3', () => {
  const projections: Record<string, [() => import('d3-geo').GeoProjection, number, number]> = {
    'azimuthal-equidistant': [geoAzimuthalEquidistant, 150, 1], orthographic: [geoOrthographic, 85, 1], 'azimuthal-equal-area': [geoAzimuthalEqualArea, 150, 1],
    // d3's stereographic is tan(c/2) on the unit sphere, half the scale at its centre; the link is true to scale there.
    stereographic: [geoStereographic, 150, 2], gnomonic: [geoGnomonic, 75, 1],
  }
  /** Angle between two lon/lat positions, accurate for small angles. */
  const between = (a: import('../../src/core/types').LonLat | null, b: import('../../src/core/types').LonLat) => {
    const v = ([l, f]: number[]) => [Math.cos(f * Math.PI / 180) * Math.cos(l * Math.PI / 180), Math.cos(f * Math.PI / 180) * Math.sin(l * Math.PI / 180), Math.sin(f * Math.PI / 180)]
    const p = v(a!), q = v(b), cross = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0])
    return Math.atan2(cross, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])
  }
  for (const [name, [d3, reach, factor]] of Object.entries(projections)) test(`${name}: a parent position goes where d3 puts it, and back`, () => {
    const random = generator(name.length * 7919)
    for (let trial = 0; trial < 20; trial++) {
      const center: [number,number] = [random() * 360 - 180, random() * 170 - 85], origin: [number,number] = [random() * 10 - 5, random() * 10 - 5], metresPerUnit = 1000 + random() * 1e6, radius = 1e6 + random() * 1e7
      const parent = {id: 'body', label: {en: 'b'}, shape: 'sphere' as const, radiusM: radius, nature: 'editorial' as const}
      const child = {id: 'plane', label: {en: 'p'}, shape: 'plane' as const, unit: 'u' as const, nature: 'editorial' as const, extent: [-1, -1, 1, 1] as [number, number, number, number],
        parent: {frame: 'body' as const, position: center, link: {kind: 'local-plane' as const, projection: name as "orthographic" | "gnomonic" | "stereographic" | "azimuthal-equidistant" | "azimuthal-equal-area", center, origin, metresPerUnit}}}
      // d3: y grows downwards, scale in units per radian of the unit sphere.
      const projection = d3().rotate([-center[0], -center[1]]).scale(factor * radius / metresPerUnit).translate([origin[0], -origin[1]]).clipAngle(null)
      for (let k = 0; k < 50; k++) {
        const target = sphereDestination(center as [number, number], random() * 360 - 180, (random() * reach) * Math.PI / 180 * radius, radius)
        const ours = parentToFrame(child, parent, target), theirs = projection(target)
        const scale = Math.max(1, Math.hypot(theirs![0] - origin[0], theirs![1] + origin[1]))
        expect(Math.abs(ours![0] - theirs![0]) / scale).toBeLessThan(1e-9)
        expect(Math.abs(ours![1] + theirs![1]) / scale).toBeLessThan(1e-9)
        const back = frameToParent(child, parent, ours!)
        const angle = between(back, target)
        expect(angle).toBeLessThan(1e-9)
      }
    }
  })
  test('where a projection does not reach, there is no counterpart', () => {
    const parent = {id: 'body', label: {en: 'b'}, shape: 'sphere' as const, radiusM: 1000, nature: 'editorial' as const}
    const child = (projection: 'orthographic' | 'gnomonic' | 'stereographic' | 'azimuthal-equal-area' | 'azimuthal-equidistant') => ({id: 'plane', label: {en: 'p'}, shape: 'plane' as const, unit: 'm' as const, nature: 'editorial' as const, extent: [-1, -1, 1, 1] as [number, number, number, number],
      parent: {frame: 'body' as const, position: [0, 0] as [number, number], link: {kind: 'local-plane' as const, projection, center: [0, 0] as [number, number], metresPerUnit: 1}}})
    expect(parentToFrame(child('orthographic'), parent, [120, 0])).toBeNull()
    expect(parentToFrame(child('gnomonic'), parent, [90, 0])).toBeNull()
    expect(parentToFrame(child('stereographic'), parent, [180, 0])).toBeNull()
    expect(frameToParent(child('orthographic'), parent, [1001, 0])).toBeNull()
    expect(frameToParent(child('azimuthal-equal-area'), parent, [2001, 0])).toBeNull()
    // Rotation: the plane's +y axis points east.
    const east = {...child('azimuthal-equidistant'), parent: {frame: 'body' as const, position: [0, 0] as [number, number], link: {kind: 'local-plane' as const, projection: 'azimuthal-equidistant' as const, center: [0, 0] as [number, number], metresPerUnit: 1, rotation: 90}}}
    const p = frameToParent(east, parent, [0, Math.PI / 2 * 1000 / 9])
    expect(p![0]).toBeCloseTo(10, 9)
    expect(p![1]).toBeCloseTo(0, 9)
  })
})

describe('affine links, chains and mistakes', () => {
  const galaxy = {id: 'galaxy', label: {en: 'g'}, shape: 'plane' as const, unit: 'ly' as const, nature: 'illustrative' as const, extent: [-100, -100, 100, 100] as [number, number, number, number]}
  const sector = {id: 'sector', label: {en: 's'}, shape: 'plane' as const, unit: 'parsec' as const, nature: 'editorial' as const, extent: [0, 0, 32, 40] as [number, number, number, number], parent: {frame: 'galaxy' as const, position: [10, 20] as [number, number], link: {kind: 'affine' as const, origin: [10, 20] as [number, number], scale: 3.26, rotation: 30}}}
  const subsector = {id: 'subsector', label: {en: 'ss'}, shape: 'plane' as const, unit: 'parsec' as const, nature: 'editorial' as const, extent: [0, 0, 8, 10] as [number, number, number, number], parent: {frame: 'sector' as const, position: [8, 10] as [number, number], link: {kind: 'affine' as const, origin: [8, 10] as [number, number], scale: 1}}}
  const world = {id: 'world', label: {en: 'w'}, shape: 'sphere' as const, radiusM: 6e6, nature: 'editorial' as const, parent: {frame: 'subsector' as const, position: [3, 4] as [number, number]}}
  const all = [galaxy, sector, subsector, world]
  test('planes in planes, both ways and through a chain', () => {
    expect(frameToParent(sector, galaxy, [0, 0])).toEqual([10, 20])
    const p = frameToParent(sector, galaxy, [1, 0])
    expect(p![0]).toBeCloseTo(10 + 3.26 * Math.cos(Math.PI / 6), 12)
    expect(p![1]).toBeCloseTo(20 + 3.26 * Math.sin(Math.PI / 6), 12)
    const random = generator(3)
    const down = frameConverter(all, 'galaxy', 'subsector'), up = frameConverter(all, 'subsector', 'galaxy')
    for (let k = 0; k < 1000; k++) {
      const q = [random() * 200 - 100, random() * 200 - 100], r = up(down(q as [number, number])!)
      expect(Math.abs(r![0] - q[0]) + Math.abs(r![1] - q[1])).toBeLessThan(1e-9)
    }
    expect(frameConverter(all, 'world', 'galaxy')([10, 10])).toEqual(up([3, 4]))
    expect(frameConverter(all, 'world', 'sector')([10, 10])).toEqual([11, 14])
    expect(frameConverter(all, 'sector', 'sector')([1, 2])).toEqual([1, 2])
  })
  test('mistakes are named', () => {
    expect(() => frameConverter(all, 'world', 'nowhere')).toThrow('Unknown frame nowhere')
    expect(() => frameConverter([...all, {id: 'lost', label: {en: 'l'}, shape: 'plane', nature: 'editorial', extent: [0, 0, 1, 1] as [number, number, number, number], parent: {frame: 'gone', position: [0, 0] as [number, number]}}], 'lost', 'galaxy')).toThrow('Unknown frame gone')
    const a = {id: 'a', label: {en: 'a'}, shape: 'plane' as const, nature: 'editorial' as const, extent: [0, 0, 1, 1] as [number, number, number, number], parent: {frame: 'b' as const, position: [0, 0] as [number, number]}}
    const b = {...a, id: 'b', parent: {frame: 'a' as const, position: [0, 0] as [number, number]}}
    expect(() => frameAncestry([a, b], 'a')).toThrow('cycle')
    expect(() => frameConverter([galaxy, {...sector, id: 'other'}], 'other', 'galaxy')).not.toThrow()
    expect(() => frameConverter([...all, {...galaxy, id: 'island', parent: undefined}], 'island', 'galaxy')).toThrow('share no ancestor')
    const flat = {...galaxy, id: 'flat'}
    expect(() => frameToParent({...sector, parent: {frame: 'flat', position: [0, 0] as [number, number], link: {kind: 'local-plane', projection: 'orthographic', center: [0, 0] as [number, number], metresPerUnit: 1}}}, flat, [0, 0])).toThrow('known radiusM')
    expect(() => frameToParent(sector, world, [0, 0])).toThrow('not a child of world')
  })
})
