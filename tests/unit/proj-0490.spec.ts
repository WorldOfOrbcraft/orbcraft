import {describe, expect, test} from 'bun:test'
import type {GeoProjection} from 'd3-geo'
import {createProjection, type ProjectionDefinition, type RawRows} from '../../src/core/projection'
import type {Camera, ProjectionId} from '../../src/core/types'
import {visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {fastInverse, registerRowInverse} from '../../src/terrain/fastInverse'
import {cylinderRowInverse, cylinderRowInverseIds, registerCylinderRowInverses} from '../../src/projections/rowInverse'
import {tissotAt} from '../../src/overlays/distortion'

// 0.49: the 31 maps added to the catalogue. projections.spec.ts runs the catalogue's checks on them (bounds, centre
// scale, cameras, invertPoint); here, what each formula promises: its inverse, its area, its rows, and the row inverse.
const ids: ProjectionId[] = [
  'wagner-1', 'wagner-2', 'wagner-3', 'putnins-p2', 'putnins-p3', 'putnins-p3p', 'putnins-p4p', 'putnins-p5', 'putnins-p5p', 'putnins-p6', 'putnins-p6p',
  'werenskiold-1', 'kavrayskiy-5', 'quartic-authalic', 'mcbryde-thomas-sine', 'hatano', 'winkel-1', 'hobo-dyer', 'trystan-edwards', 'smyth-equal-surface',
  'balthasart', 'tobler-world-in-a-square', 'braun', 'gall-isographic', 'cassini', 'transverse-cylindrical-equal-area', 'airy', 'nicolosi', 'ginzburg-6',
  'ginzburg-9', 'eckert-greifendorff',
]
const definitions = new Map<ProjectionId, ProjectionDefinition>()
for (const id of ids) {
  const entry = await import(`../../src/projections/by-id/${id}.ts`)
  entry.register()
  definitions.set(id, entry.definition)
}
// The hemispheric maps (Airy's minimum-error azimuthal and Nicolosi's globular) are taken within 80° of their centre.
const hemispheric = new Set(['airy', 'nicolosi'])

test('Putniņš P6 approaches both poles from inside without reversing longitude', () => {
  const def = definitions.get('putnins-p6')!
  const project = def.create().scale(1).translate([0, 0])
  for (const sign of [-1, 1]) {
    let previous = 0
    for (const gap of [0.01, 0.006, 0.005, 1e-4, 1e-6, 1e-7, 1e-9, 1e-11, 0]) {
      const latitude = sign * (90 - gap)
      const [x, y] = project([180, latitude])!
      expect(-sign * y).toBeGreaterThan(previous)
      expect(Math.abs(y)).toBeLessThanOrEqual(def.bounds!()[1][1])
      if (gap) expect(x).toBeGreaterThan(0)
      else expect(x).toBe(0)
      expect(project.invert!([x, y])![1]).toBeCloseTo(latitude, 9)
      previous = Math.abs(y)
    }
  }
})

test('the 31 maps are in the catalogue with their ids', () => {
  expect([...definitions.keys()]).toEqual(ids)
  for (const [id, definition] of definitions) expect(definition.id).toBe(id)
})

describe('forward and inverse', () => {
  for (const id of ids) test(`${id}: the inverse returns the position to 1e-6°`, () => {
    const projection = definitions.get(id)!.create()
    let worst = 0, taken = 0
    const reach = hemispheric.has(id) ? 80 : 175
    for (let lat = -85; lat <= 85; lat += 5) for (let lon = -reach; lon <= reach; lon += 5) {
      const xy = projection([lon, lat])
      expect(xy, `${id} at ${lon},${lat}`).toBeTruthy()
      const back = projection.invert!(xy!)
      expect(back, `${id} back at ${lon},${lat}`).toBeTruthy()
      worst = Math.max(worst, Math.abs(back![0] - lon), Math.abs(back![1] - lat)); taken++
    }
    expect(taken).toBeGreaterThan(1000)
    expect(worst).toBeLessThan(1e-6)
  })
})

describe('equal area', () => {
  // The area scale of the indicatrix, by differences of the d3 projection, is one constant wherever the map is defined
  // (Hatano's: one in each hemisphere). The constant is PROJ's rounding of the published coefficients, near 1; Werenskiold
  // I is Putniņš P4′ drawn 5π/12 times larger in area (PROJ weren.cpp: C_x = 1, C_y = π√2). The lattice keeps 15° from
  // the transverse maps' poles on the equator at ±90°, where a finite difference cannot see the area.
  const areaScale: Record<string, number> = {'werenskiold-1': 5 * Math.PI / 12}
  for (const id of ids.filter(id => definitions.get(id)!.properties.includes('equal-area'))) test(`${id}: constant area scale`, () => {
    const projection = definitions.get(id)!.create()
    for (const hemisphere of [-1, 1]) {
      let min = Infinity, max = 0
      for (let lat = 5; lat <= 80; lat += 15) for (let lon = -165; lon <= 165; lon += 30) {
        const t = tissotAt(projection, [lon, hemisphere * lat])
        expect(t, `${id} at ${lon},${hemisphere * lat}`).not.toBeNull()
        min = Math.min(min, t!.area); max = Math.max(max, t!.area)
      }
      expect(max / min - 1, id).toBeLessThan(1e-7)
      expect(Math.abs(max / (areaScale[id] ?? 1) - 1), id).toBeLessThan(2e-5)
    }
  })
  test('the equal-area maps are the expected ones', () => {
    expect(ids.filter(id => definitions.get(id)!.properties.includes('equal-area'))).toEqual([
      'wagner-1', 'putnins-p2', 'putnins-p4p', 'putnins-p6', 'putnins-p6p', 'werenskiold-1', 'kavrayskiy-5', 'quartic-authalic', 'mcbryde-thomas-sine',
      'hatano', 'hobo-dyer', 'trystan-edwards', 'smyth-equal-surface', 'balthasart', 'tobler-world-in-a-square', 'transverse-cylindrical-equal-area',
      'eckert-greifendorff',
    ])
  })
})

describe('rows', () => {
  const rowed = ids.filter(id => (definitions.get(id)!.frame?.raw as {rows?: unknown} | undefined)?.rows)
  test('16 separable maps carry their rows through their frame', () => {
    expect(rowed.length).toBe(16)
    expect(rowed).not.toContain('hatano')
  })
  for (const id of rowed) test(`${id}: rows are the raw projection and its inverse, to the bit`, () => {
    const raw = definitions.get(id)!.frame!.raw as ((l: number, p: number) => [number, number]) & {invert: (x: number, y: number) => [number, number]; rows: () => RawRows}
    const rows = raw.rows()
    let compared = 0
    for (let i = -90; i <= 90; i += 0.7) {
      const phi = i * Math.PI / 180
      rows.at(phi)
      for (const lambda of [-Math.PI, -1.3, 0, 0.4, 2.9]) {
        const xy = raw(lambda, phi)
        expect(Object.is(rows.y, xy[1])).toBe(true)
        expect(Object.is(rows.x(lambda), xy[0])).toBe(true)
        rows.row(xy[1])
        const back = raw.invert(xy[0], xy[1])
        expect(Object.is(rows.phi, back[1])).toBe(true)
        expect(Object.is(rows.lambda(xy[0]), back[0])).toBe(true)
        rows.at(phi); compared++
      }
    }
    expect(compared).toBeGreaterThan(1000)
  })
  test('the frames are pseudocylindrical: x per radian even in φ and falling toward the poles, y rising', () => {
    for (const id of rowed) {
      const raw = definitions.get(id)!.frame!.raw
      let lastY = -Infinity, lastG = Infinity
      for (let i = 0; i <= 900; i++) {
        const phi = i / 10 * Math.PI / 180, [x, y] = raw(Math.PI, phi) as [number, number], [xs] = raw(Math.PI, -phi) as [number, number]
        expect(x, id).toBe(xs)
        expect(x <= lastG + 1e-15, `${id} at ${i / 10}`).toBe(true)
        lastG = x
        expect(y >= lastY, `${id} y at ${i / 10}`).toBe(true)
        lastY = y
      }
    }
  })
})

describe('row inverse', () => {
  const viewport = {width: 960, height: 540}, width = 320, height = 180
  const cameras: Camera[] = [{longitude: 0, latitude: 0, zoom: 1}, {longitude: 20, latitude: 15, zoom: 3}, {longitude: 180, latitude: -60, zoom: 2}, {longitude: -73, latitude: 41, zoom: 9}, {longitude: 543.25, latitude: -30, zoom: .6}]
  function scan(projection: GeoProjection, kind: ProjectionId, frame: Parameters<typeof visitProjectedPixels>[2]) {
    const out = new Float64Array(2 * frame.width * frame.height).fill(NaN)
    visitProjectedPixels(projection, kind, frame, (offset, p) => { out[offset / 2] = p[0]; out[offset / 2 + 1] = p[1] })
    return out
  }
  test('the 24 ids of the module are maps of the catalogue', () => {
    expect(cylinderRowInverseIds.length).toBe(24)
    for (const id of cylinderRowInverseIds) expect(definitions.has(id), id).toBe(true)
  })
  test('rows are the exact inverse to the bit; affine rows within 1e-9°; the same pixels are painted', () => {
    let planned = 0
    const counting: typeof cylinderRowInverse = (...args) => {
      const plan = cylinderRowInverse(...args)
      return plan && {row(y) { const span = plan.row(y); if (span) planned++; return span }}
    }
    const off = registerCylinderRowInverses(registerRowInverse)
    off()
    const removals = cylinderRowInverseIds.map(id => registerRowInverse(id, counting))
    try {
      for (const id of cylinderRowInverseIds) {
        const bitwise = Boolean((definitions.get(id)!.frame?.raw as {rows?: unknown} | undefined)?.rows)
        let worst = 0, compared = 0
        for (const camera of cameras) {
          const projection = createProjection(id, camera, viewport), frame = {camera, viewport, width, height}
          const exact = scan(projection, id, frame), fast = scan(projection, id, {...frame, inverse: fastInverse})
          for (let i = 0; i < exact.length; i += 2) {
            expect(Number.isNaN(fast[i]), `${id} pixel ${i / 2}`).toBe(Number.isNaN(exact[i]))
            if (Number.isNaN(exact[i])) continue
            if (bitwise) {
              expect(Object.is(fast[i], exact[i]) && Object.is(fast[i + 1], exact[i + 1]), `${id} pixel ${i / 2}`).toBe(true)
            } else {
              let dl = Math.abs(fast[i] - exact[i]); if (dl > 180) dl = 360 - dl
              worst = Math.max(worst, dl, Math.abs(fast[i + 1] - exact[i + 1]))
            }
            compared++
          }
        }
        expect(compared, id).toBeGreaterThan(10_000)
        expect(worst, id).toBeLessThan(1e-9)
      }
      expect(planned).toBeGreaterThan(5_000)
    } finally {
      for (const remove of removals) remove()
    }
  }, 120_000)
  test('a turned or mirrored map gets no plan', () => {
    const projection = createProjection('putnins-p2', {longitude: 0, latitude: 0, zoom: 1}, viewport)
    expect(cylinderRowInverse(projection.angle(10), 'putnins-p2', undefined, viewport)).toBeUndefined()
    const mirrored = createProjection('putnins-p2', {longitude: 0, latitude: 0, zoom: 1}, viewport).reflectX(true)
    expect(cylinderRowInverse(mirrored, 'putnins-p2', undefined, viewport)).toBeUndefined()
  })
})
