// Float64 offline shallow-water and seismic paths (src/simulation/{shallowWater,seismic}Precise.ts) against the
// Float32 realtime reference of planetForces/{fluid,seismic}.ts forced onto the TypeScript backend.
import {expect, test} from 'bun:test'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createFluidLayer} from '../../src/simulation/planetForces/fluid'
import {createSeismicField} from '../../src/simulation/planetForces/seismic'
import {createPreciseFluidLayer} from '../../src/simulation/shallowWaterPrecise'
import {createPreciseSeismicField} from '../../src/simulation/seismicPrecise'

const R = 6371008.8
const notF32 = (a: Float64Array) => { for (const x of a) if (x !== Math.fround(x)) return true; return false }

test('seismic: Float64 field tracks the Float32 reference, keeps non-Float32 values, and is deterministic', () => {
  const g = createForceGrid(96, 48, R)
  const f32 = createSeismicField(g, 3500, 200, 'ts')
  const f64 = createPreciseSeismicField(g, 3500, 200)
  const again = createPreciseSeismicField(g, 3500, 200)
  const sources = [{i: 20 * 96 + 10, atS: 0, dv: .37}, {i: 30 * 96 + 70, atS: 400, dv: .21}]
  for (const f of [f32, f64, again]) f.add(sources)
  let t32 = 0, t64 = 0
  for (let s = 0; s < 40; s++) {t32 += f32.step(600, 20); t64 += f64.step(600, 20); again.step(600, 20)}
  expect(t64).toBe(t32)
  expect(f64.w).toBeInstanceOf(Float64Array)
  expect(notF32(f64.w)).toBe(true)
  expect(Array.from(again.w)).toEqual(Array.from(f64.w))
  let num = 0, den = 0
  for (let i = 0; i < g.N; i++) {num = Math.max(num, Math.abs(f64.w[i] - f32.w[i])); den = Math.max(den, Math.abs(f64.w[i]))}
  expect(den).toBeGreaterThan(0)
  expect(num / den).toBeLessThan(1e-3)
  const shake = new Float64Array(g.N)
  expect(f64.shake(shake, 1)).toBeGreaterThan(0)
  const back = f64.snapshot(), w0 = f64.w.slice()
  f64.step(600, 20); back()
  expect(Array.from(f64.w)).toEqual(Array.from(w0))
})

test('shallow water: Float64 layer conserves volume tighter than Float32 state, matches the reference, restores snapshots', () => {
  const g = createForceGrid(64, 32, R)
  const bed = new Float32Array(g.N).fill(-4000)
  for (let y = 12; y < 18; y++) for (let x = 20; x < 28; x++) bed[y * 64 + x] = 50
  const settings = {gravity: 9.81, rotation: 7.292e-5, density: 1025, drag: .0025, dampingS: 0}
  const ref = createFluidLayer(g, {...settings, backend: 'ts'}), hi = createPreciseFluidLayer(g, settings)
  ref.rest(bed, 0); hi.rest(bed, 0)
  for (let y = 14; y < 16; y++) for (let x = 40; x < 44; x++) {ref.h[y * 64 + x] += 3; hi.h[y * 64 + x] += 3}
  const v0 = hi.volume()
  expect(hi.volume()).toBeCloseTo(ref.volume(), -3)
  for (let s = 0; s < 30; s++) {ref.step(300, bed, null, 40); hi.step(300, bed, null, 40)}
  expect(hi.u).toBeInstanceOf(Float64Array)
  expect(notF32(hi.u)).toBe(true)
  expect(Math.abs(hi.volume() - v0) / v0).toBeLessThan(1e-12)
  let diff = 0, ref2 = 0
  for (let i = 0; i < g.N; i++) {diff = Math.max(diff, Math.abs(hi.h[i] - ref.h[i])); ref2 = Math.max(ref2, Math.abs(ref.h[i]))}
  expect(diff / ref2).toBeLessThan(1e-3)
  const back = hi.snapshot(), h0 = hi.h.slice(), u0 = hi.u.slice()
  hi.step(300, bed, null, 40); back()
  expect(Array.from(hi.h)).toEqual(Array.from(h0))
  expect(Array.from(hi.u)).toEqual(Array.from(u0))
})
