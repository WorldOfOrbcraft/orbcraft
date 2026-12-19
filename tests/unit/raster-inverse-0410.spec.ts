import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {registerFastInverse, visitProjectedPixels, type PixelInverseMethod, type RowState} from '../../src/terrain/projectedPixels'
import {fastInverse, registerRowInverse} from '../../src/terrain/fastInverse'
import {renderTerrain} from '../../src/terrain/index'
import {register as registerInterruptedMollweide} from '../../src/projections/by-id/interrupted-mollweide'
import {register as registerHomolosine} from '../../src/projections/by-id/interrupted-homolosine'
import {register as registerBoggs} from '../../src/projections/by-id/interrupted-boggs'
import {register as registerSinusoidal} from '../../src/projections/by-id/interrupted-sinusoidal'
import {register as registerMiller} from '../../src/projections/by-id/miller'
import type {Camera, LonLat, ProjectionId} from '../../src/core/types'
import type {GeoProjection} from 'd3-geo'

// 0.41: the approximate inverse as a method of its own module, extended to maps cut into lobes, and a host's own rows.
registerInterruptedMollweide(); registerHomolosine(); registerBoggs(); registerSinusoidal(); registerMiller()
let seed = 4101
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const cameras = (): Camera[] => [
  {longitude: 20, latitude: 15, zoom: 3}, {longitude: 0, latitude: 0, zoom: 1}, {longitude: 0, latitude: 80, zoom: 2},
  {longitude: 180, latitude: -60, zoom: 8}, {longitude: -73, latitude: 41, zoom: 14}, {longitude: 543.25, latitude: -89, zoom: .4},
  ...Array.from({length: 8}, () => ({longitude: random() * 720 - 360, latitude: random() * 180 - 90, zoom: random() * 6})),
]
function scan(projection: GeoProjection, kind: ProjectionId, frame: Parameters<typeof visitProjectedPixels>[2]) {
  const out = new Float64Array(2 * frame.width * frame.height).fill(NaN)
  visitProjectedPixels(projection, kind, frame, (offset, p) => { out[offset / 2] = p[0]; out[offset / 2 + 1] = p[1] })
  return out
}
/** Whether two scans hold the same doubles (NaN for a pixel not visited) to the bit. */
const same = (a: Float64Array, b: Float64Array) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

test('maps cut into lobes take the fast inverse to the bit, on the same pixels, and most lobe pixels skip the exact inverter', () => {
  // A method that counts how many pixels of the lobes' rows fall back to the exact inverter.
  let offered = 0, fellBack = 0, lobedRows = 0
  const counting: PixelInverseMethod = {name: 'counting', row(state: RowState, first, count, width, columns, out) {
    if (state.lambda !== 4) return fastInverse.row(state, first, count, width, columns, out)
    const lobes = state.lobes!, invert = lobes.invert!
    lobes.invert = (x: number, point: LonLat) => { fellBack++; invert(x, point) }
    try {
      const taken = fastInverse.row(state, first, count, width, columns, out)
      if (taken) { offered += count; lobedRows++ }
      return taken
    } finally { lobes.invert = invert }
  }}
  const viewport = {width: 960, height: 540}, width = 480, height = 270
  let compared = 0
  for (const kind of ['interrupted-mollweide', 'interrupted-homolosine', 'interrupted-boggs', 'interrupted-sinusoidal'] as ProjectionId[]) for (const camera of cameras()) {
    const projection = createProjection(kind, camera, viewport), frame = {camera, viewport, width, height}
    const exact = scan(projection, kind, frame), fast = scan(projection, kind, {...frame, inverse: counting}), method = scan(projection, kind, {...frame, inverse: fastInverse})
    for (let i = 0; i < exact.length; i++) {
      // NaN marks a pixel not visited; Object.is compares the doubles to the bit.
      expect(Object.is(fast[i], exact[i])).toBe(true)
      expect(Object.is(method[i], exact[i])).toBe(true)
    }
    for (let i = 0; i < exact.length; i += 2) if (!Number.isNaN(exact[i])) compared++
  }
  expect(compared).toBeGreaterThan(500_000)
  expect(lobedRows).toBeGreaterThan(5_000)
  // Only lobes whose ends fail the checks (near the poles, where the forward map's Newton solve is loosest) fall back.
  expect(fellBack / offered).toBeLessThan(.05)
})

test('a host registers its own row inverse for a map without a built-in plan; the exact mode never takes it', () => {
  // A host's rows for Miller's cylinder turned about the axis alone: on a row φ is constant and λ affine in x, so the
  // row takes two exact inverses at its ends and interpolates. The span keeps 1 px inside the clip rectangle.
  let calls = 0
  const off = registerRowInverse('miller', projection => {
    const extent = projection.clipExtent(), k = projection.scale(), [tx] = projection.translate()
    if (!extent) return undefined
    const [[x0, y0], [x1, y1]] = extent, from = Math.max(x0, tx - k * Math.PI) + 1, to = Math.min(x1, tx + k * Math.PI) - 1
    return {row(y) {
      if (!(y > y0 + 1 && y < y1 - 1) || !(from < to)) return undefined
      const a = projection.invert!([from, y]), b = projection.invert!([to, y])
      if (!a || !b) return undefined
      let span = b[0] - a[0]
      if (span < 0) span += 360
      return {from, to, run(first, count, w, columns, out) {
        calls++
        for (let i = 0; i < count; i++) {
          const x = (first + i + .5) * w / columns
          out[2 * i] = a[0] + (x - from) / (to - from) * span; out[2 * i + 1] = a[1]
        }
      }}
    }}
  })
  try {
    const viewport = {width: 960, height: 540}, width = 320, height = 180, worst = {lon: 0, lat: 0}
    for (const camera of cameras()) {
      const projection = createProjection('miller', camera, viewport), frame = {camera, viewport, width, height}
      const exact = scan(projection, 'miller', frame)
      const before = calls
      expect(same(scan(projection, 'miller', {...frame, inverse: 'exact'}), exact)).toBe(true)
      // 'fast' without a registered method paints exactly (and warns once in a development build).
      registerFastInverse(undefined)
      expect(same(scan(projection, 'miller', {...frame, inverse: 'fast'}), exact)).toBe(true)
      expect(calls).toBe(before)
      registerFastInverse(fastInverse)
      const fast = scan(projection, 'miller', {...frame, inverse: camera.zoom > 2 ? 'fast' : fastInverse})
      for (let i = 0; i < exact.length; i += 2) {
        expect(Number.isNaN(fast[i])).toBe(Number.isNaN(exact[i]))
        if (Number.isNaN(exact[i])) continue
        let dl = Math.abs(fast[i] - exact[i]); if (dl > 180) dl = 360 - dl
        worst.lon = Math.max(worst.lon, dl); worst.lat = Math.max(worst.lat, Math.abs(fast[i + 1] - exact[i + 1]))
      }
    }
    expect(calls).toBeGreaterThan(1000)
    expect(worst.lon).toBeLessThan(1e-9)
    expect(worst.lat).toBe(0)
  } finally { off(); registerFastInverse(undefined) }
  // Removed, 'fast' on Miller is exact again.
  const camera = {longitude: 20, latitude: 15, zoom: 3}, viewport = {width: 960, height: 540}, projection = createProjection('miller', camera, viewport)
  const before = calls
  scan(projection, 'miller', {camera, viewport, width: 96, height: 54, inverse: fastInverse})
  expect(calls).toBe(before)
})

test('terrain frames on a map cut into lobes paint the same bytes with the fast inverse', () => {
  const grid = {width: 256, height: 128, bounds: [-180, -90, 180, 90] as [number, number, number, number],
    values: Float32Array.from({length: 256 * 128}, (_, i) => Math.sin(i / 37) * 3000 + Math.cos(i / 501) * 2000)}
  const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
  for (const projection of ['interrupted-homolosine', 'interrupted-mollweide'] as ProjectionId[]) for (const camera of cameras().slice(0, 4)) {
    const frame = {id: 1, projection, camera, viewport: {width: 640, height: 360}, width: 320, height: 180, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
    expect(renderTerrain(grid, {...frame, inverse: fastInverse})).toEqual(renderTerrain(grid, frame))
  }
})
