// The plate-drift kernel (native/compute/kernels.rs `drift`) against a TypeScript port of its 0.22
// form: Rodrigues rotation per plate and cell, hypot for the latitude. 0.23 builds each plate's
// rotation matrix once and uses sqrt(x² + y²) on the unit vector (docs/raster-0230.md, benchmarks).
import {test, expect} from 'bun:test'
import {reconstructPlateDrift, type KinematicPlate} from '../../src/simulation/tectonics.ts'
import {sampleElevation, type ElevationGrid} from '../../src/terrain/grid.ts'

type V3 = [number, number, number]
const rad = Math.PI / 180
const vector = (lon: number, lat: number): V3 => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function legacyDrift(grid: ElevationGrid, model: readonly KinematicPlate[], timeMyr: number): Float32Array {
  const plates = model.map(p => {const angle = -timeMyr * p.degreesPerMyr * rad; return {center: vector(...p.center), axis: vector(...p.pole), c: Math.cos(angle), s: Math.sin(angle)}})
  const inverse = (p: typeof plates[number], v: V3): V3 => {
    const [x, y, z] = p.axis, cross = [y * v[2] - z * v[1], z * v[0] - x * v[2], x * v[1] - y * v[0]], d = dot(p.axis, v) * (1 - p.c)
    return [0, 1, 2].map(i => v[i] * p.c + cross[i] * p.s + p.axis[i] * d) as V3
  }
  const {width: w, height: h, bounds: [west, south, east, north]} = grid, out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lon = east - west === 360 && x + 1 === w ? west : west + x / (w - 1) * (east - west), lat = north - y / (h - 1) * (north - south)
    const point = vector(lon, lat)
    let best = -Infinity, chosen: V3 | undefined
    plates.forEach((p, i) => {
      const source = inverse(p, point), score = dot(source, p.center)
      if (score <= best) return
      if (plates.some((q, j) => {const other = dot(source, q.center); return other > score || (j < i && other === score)})) return
      best = score; chosen = source
    })
    out[y * w + x] = chosen ? sampleElevation(grid, Math.atan2(chosen[1], chosen[0]) / rad, Math.atan2(chosen[2], Math.hypot(chosen[0], chosen[1])) / rad) ?? NaN : NaN
  }
  return out
}

test('drift with per-plate matrices and sqrt equals the 0.22 algorithm to within one f32 step', () => {
  for (const [count, w, h, time] of [[3, 181, 91, 40], [12, 241, 121, 120], [30, 120, 61, 15]]) {
    const values = Float32Array.from({length: w * h}, (_, i) => 3000 * Math.sin(i % w * .11) * Math.cos(Math.floor(i / w) * .07) + 200)
    const grid: ElevationGrid = {width: w, height: h, bounds: [-180, -90, 180, 90], values}
    const plates: KinematicPlate[] = Array.from({length: count}, (_, i) => ({id: 'p' + i, center: [i * 37 % 360 - 180, (i * 53 % 160) - 80], pole: [i * 71 % 360 - 180, (i * 29 % 170) - 85], degreesPerMyr: .2 + i * .07}))
    const now = reconstructPlateDrift(grid, [], plates, time).terrain.values, old = legacyDrift(grid, plates, time)
    let differing = 0
    for (let i = 0; i < now.length; i++) {
      if (Object.is(now[i], old[i])) continue
      differing++
      expect(Math.abs(now[i] - old[i])).toBeLessThanOrEqual(Math.abs(old[i]) * 2 ** -23 * 2 + 1e-9)
    }
    expect(differing / now.length).toBeLessThan(.01)
  }
})
