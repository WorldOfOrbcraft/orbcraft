import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {wrapLongitude} from '../../src/core/angles'
import {registerFastInverse, visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {fastInverse, tableAtan2} from '../../src/terrain/fastInverse'
import {paintSurfaceLayers, renderTerrain} from '../../src/terrain/index'
import {register as registerEquidistant} from '../../src/projections/by-id/azimuthal-equidistant'
import {register as registerEqualArea} from '../../src/projections/by-id/azimuthal-equal-area'
import {register as registerStereographic} from '../../src/projections/by-id/stereographic'
import {register as registerGnomonic} from '../../src/projections/by-id/gnomonic'
import {register as registerMollweide} from '../../src/projections/by-id/mollweide'
import {register as registerSatellite} from '../../src/projections/by-id/satellite'
import {register as registerInterrupted} from '../../src/projections/by-id/interrupted-mollweide'
import type {Camera, ProjectionId} from '../../src/core/types'

// 0.40: the approximate pixel inverse (`inverse: 'fast'`) and the remainder-free wrap of `wrapLongitude`.
// 0.41: 'fast' takes the registered method; without one a scan is exact.
registerFastInverse(fastInverse)
registerEquidistant(); registerEqualArea(); registerStereographic(); registerGnomonic(); registerMollweide(); registerSatellite(); registerInterrupted()
let seed = 4001
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

test('tableAtan2 stays within 2e-15 rad of Math.atan2 and agrees on zeros', () => {
  let worst = 0
  const check = (y: number, x: number) => { worst = Math.max(worst, Math.abs(tableAtan2(y, x) - Math.atan2(y, x))) }
  for (let i = 0; i < 2_000_000; i++) {
    const y = (random() - .5) * Math.exp((random() - .5) * 60), x = (random() - .5) * Math.exp((random() - .5) * 60)
    check(y, x); check(x, y)
  }
  // The table's knots and the octant boundaries, where |d| is largest or the reflections meet.
  for (let i = 0; i <= 128; i++) for (const t of [i / 128, i / 128 + 1e-17, i / 128 - 2 ** -60]) for (const [sy, sx] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { check(sy * t, sx); check(sy, sx * t) }
  expect(worst).toBeLessThan(2e-15)
  for (const y of [0, -0]) for (const x of [0, -0, 1, -1]) expect(Object.is(tableAtan2(y, x), Math.atan2(y, x))).toBe(true)
  for (const y of [1, -1]) for (const x of [0, -0]) expect(tableAtan2(y, x)).toBe(Math.atan2(y, x))
})

test('wrapLongitude keeps its result to the bit', () => {
  const reference = (value: number) => ((value + 180) % 360 + 360) % 360 - 180
  const same = (v: number) => Object.is(wrapLongitude(v), reference(v)) && Object.is(wrapLongitude(v, 'east'), reference(v) === -180 && v > 0 ? 180 : reference(v))
  let bad = 0
  for (let i = 0; i < 4_000_000; i++) {
    const v = (random() - .5) * 360 * (i % 5 === 0 ? 4 : 1) * (i % 7 === 0 ? 1e-12 : 1)
    if (!same(v)) bad++
  }
  // Neighbours of the seams and of values whose sums round to 360 or 720.
  const next = (v: number, n: number) => { const b = new Float64Array([v]), u = new BigInt64Array(b.buffer); u[0] += BigInt(n) * (v >= 0 ? 1n : -1n); return b[0] }
  for (const v of [180, -180, 0, -0, 540, -540, 360, -360, 1e-300, -1e-300, 2 ** -1074, Infinity, -Infinity, NaN]) for (let n = -64; n <= 64; n++) {
    const w = v === 0 || !Number.isFinite(v) ? v : next(v, n)
    if (!same(w)) bad++
  }
  expect(bad).toBe(0)
})

const kinds: ProjectionId[] = ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic', 'mollweide', 'azimuthal-equidistant',
  'azimuthal-equal-area', 'stereographic', 'gnomonic', 'satellite', 'interrupted-mollweide']
const cameras = (): Camera[] => [
  {longitude: 20, latitude: 15, zoom: 3}, {longitude: 0, latitude: 0, zoom: 1}, {longitude: 0, latitude: 89.5, zoom: 2},
  {longitude: 180, latitude: -60, zoom: 8}, {longitude: -73, latitude: 41, zoom: 14}, {longitude: 543.25, latitude: -89, zoom: .4},
  ...Array.from({length: 6}, () => ({longitude: random() * 720 - 360, latitude: random() * 180 - 90, zoom: random() * 6})),
]

test('the fast inverse stays within 1e-9 degrees and 1e-8 px of the exact one and visits the same pixels', () => {
  const viewport = {width: 960, height: 540}, width = 320, height = 180, degree = Math.PI / 180
  const worst = {lat: 0, lon: 0, ground: 0, px: 0}
  let compared = 0
  for (const kind of kinds) for (const camera of cameras()) {
    const projection = createProjection(kind, camera, viewport), frame = {camera, viewport, width, height}
    const exact = new Float64Array(2 * width * height).fill(NaN), fast = new Float64Array(2 * width * height).fill(NaN)
    visitProjectedPixels(projection, kind, frame, (offset, p) => { exact[offset / 2] = p[0]; exact[offset / 2 + 1] = p[1] })
    visitProjectedPixels(projection, kind, {...frame, inverse: 'fast'}, (offset, p) => { fast[offset / 2] = p[0]; fast[offset / 2 + 1] = p[1] })
    for (let i = 0; i < exact.length; i += 2) {
      expect(Number.isNaN(fast[i])).toBe(Number.isNaN(exact[i]))
      if (Number.isNaN(exact[i])) continue
      compared++
      let dl = Math.abs(fast[i] - exact[i]); if (dl > 180) dl = 360 - dl
      worst.lon = Math.max(worst.lon, dl); worst.lat = Math.max(worst.lat, Math.abs(fast[i + 1] - exact[i + 1]))
      worst.ground = Math.max(worst.ground, dl * Math.cos(exact[i + 1] * degree))
      const a = projection([exact[i], exact[i + 1]]), b = projection([fast[i], fast[i + 1]])
      if (a && b) worst.px = Math.max(worst.px, Math.hypot(a[0] - b[0], a[1] - b[1]))
    }
  }
  expect(compared).toBeGreaterThan(400_000)
  expect(worst.lat).toBeLessThan(1e-9)
  expect(worst.lon).toBeLessThan(1e-9)
  expect(worst.ground).toBeLessThan(1e-9)
  expect(worst.px).toBeLessThan(1e-8)
})

test('the default and explicit exact inverses paint the same bytes; the fast one paints these frames the same too', () => {
  const grid = {width: 256, height: 128, bounds: [-180, -90, 180, 90] as [number, number, number, number],
    values: Float32Array.from({length: 256 * 128}, (_, i) => Math.sin(i / 37) * 3000 + Math.cos(i / 501) * 2000)}
  const layers = [{id: 'scalar', kind: 'scalar' as const, grid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#f7fbff', '#7f2704'], opacity: .6}]
  const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
  for (const projection of ['natural-earth', 'orthographic', 'mercator'] as const) for (const camera of cameras().slice(0, 4)) {
    const frame = {id: 1, projection, camera, viewport: {width: 640, height: 360}, width: 320, height: 180, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
    const base = renderTerrain(grid, frame, layers)
    expect(renderTerrain(grid, {...frame, inverse: 'exact'}, layers)).toEqual(base)
    // Bytes may differ where a sample lands within 1e-9 degrees of a cell edge; none does on these frames.
    expect(renderTerrain(grid, {...frame, inverse: 'fast'}, layers)).toEqual(base)
    const blank = new Uint8ClampedArray(320 * 180 * 4)
    expect(paintSurfaceLayers(blank, layers, {...frame, inverse: 'fast'})).toEqual(paintSurfaceLayers(blank, layers, frame))
  }
})
