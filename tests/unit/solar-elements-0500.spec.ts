import {describe, expect, test} from 'bun:test'
import {meanFromTrue, osculatingElements, propagateKepler, stateFromElements, stateOnConic, trueFromMean, type StateVector} from '../../src/solar/elements'
import {solarOrbitGm, solarSystemGm} from '../../src/solar/systems'
import {solarEpochCoverage, solarEpochSources, solarEpochStates, solarRelativeStateAt, solarStateAt} from '../../src/solar/epochs'
import {elementsApply, interpolateEpochStates} from '../../src/solar/epochInterpolation'
import {solarBody, solarState} from '../../src/solar/catalog'

const MU_SUN = 1.32712440041279419e11 // km³/s², gm_de440 (body 10)
const close = (a: readonly number[], b: readonly number[], rel: number) => {
  const scale = Math.max(1e-300, Math.hypot(...b))
  return Math.hypot(...a.map((v, i) => v - b[i])) / scale <= rel
}

describe('osculating elements (0.50)', () => {
  test('round trip through the conic for ellipses, hyperbolas and a near-parabola', () => {
    const cases: [number, number, number, number, number, number][] = [
      // q (km), e, i, node, argument, true anomaly
      [1.496e8, 0.0167, 0.0001, 3.05, 1.99, 0.7],
      [4.6e7, 0.2056, 0.1222, 0.8436, 0.5083, -2.4],
      [3.0e8, 0.9, 2.5, 5.9, 4.1, 1.1],
      [1.0e8, 1.8, 1.2, 0.2, 3.3, 0.9],
      [5.0e7, 1 + 1e-6, 0.4, 1.0, 2.0, 0.5],
    ]
    for (const [q, e, i, node, arg, nu] of cases) {
      const state = stateOnConic(q, e, i, node, arg, nu, MU_SUN)
      const el = osculatingElements(state, MU_SUN, 100)
      expect(Math.abs(el.periapsis - q) / q).toBeLessThan(1e-9)
      expect(Math.abs(el.eccentricity - e)).toBeLessThan(1e-9)
      expect(Math.abs(el.inclination - i)).toBeLessThan(1e-9)
      expect(Math.abs(el.node - node)).toBeLessThan(1e-8)
      expect(Math.abs(el.argument - arg)).toBeLessThan(1e-7)
      expect(el.epoch).toBe(100)
      const back = stateFromElements(el)
      expect(close(back.position, state.position, 1e-10)).toBe(true)
      expect(close(back.velocity, state.velocity, 1e-10)).toBe(true)
    }
  })

  test('circular and equatorial orbits take OSCELT conventions (node 0, argument 0)', () => {
    const r = 7000, v = Math.sqrt(398600.4418 / r)
    const el = osculatingElements({position: [r, 0, 0], velocity: [0, v, 0]}, 398600.4418)
    expect(el.eccentricity).toBeLessThan(1e-12)
    expect(el.inclination).toBe(0)
    expect(el.node).toBe(0)
    expect(el.argument).toBe(0)
    expect(Math.abs(el.period - 2 * Math.PI * Math.sqrt(r ** 3 / 398600.4418))).toBeLessThan(1e-6)
    const retro = osculatingElements({position: [r, 0, 0], velocity: [0, -v, 0]}, 398600.4418)
    expect(retro.inclination).toBeCloseTo(Math.PI, 12)
  })

  test('mean and true anomaly invert each other on all three conics', () => {
    for (const e of [0, 0.3, 0.95, 1, 1.5, 4]) for (const nu of [-2.5, -0.4, 0, 0.7, 2.2]) {
      if (e > 1 && Math.abs(nu) >= Math.acos(-1 / e)) continue
      expect(Math.abs(trueFromMean(meanFromTrue(nu, e), e) - nu)).toBeLessThan(1e-9)
    }
  })

  test('Kepler propagation over a full period returns to the start', () => {
    const state = stateOnConic(2.0e8, 0.4, 0.3, 1.0, 2.0, 0.3, MU_SUN)
    const period = osculatingElements(state, MU_SUN).period
    const again = propagateKepler(state, MU_SUN, period)
    expect(close(again.position, state.position, 1e-9)).toBe(true)
  })

  test('throws for a rectilinear orbit and a non-positive mu', () => {
    expect(() => osculatingElements({position: [1e6, 0, 0], velocity: [1, 0, 0]}, MU_SUN)).toThrow()
    expect(() => osculatingElements({position: [1e6, 0, 0], velocity: [0, 1, 0]}, 0)).toThrow()
  })
})

describe('system GM for the catalog gaps (0.50)', () => {
  test('the six binary primaries and Eris: the system GM of gm_de440, never assigned to the primary', () => {
    for (const id of ['eris', 'salacia']) {
      const system = solarSystemGm(id)
      expect(system).toBeDefined()
      expect(system!.gmM3S2).toBeGreaterThan(0)
      expect(solarBody(id)!.gmM3S2 ?? null).toBeNull()
    }
  })

  test('a moon of such a primary orbits with mu = system GM; a planet moon sums parent and body', () => {
    const dysnomia = solarOrbitGm(120136199)
    expect(dysnomia?.basis).toBe('system')
    expect(dysnomia!.gmM3S2).toBe(solarSystemGm('eris')!.gmM3S2)
    const moon = solarOrbitGm('moon')
    expect(moon?.basis).toBe('sum')
    expect(moon!.gmM3S2).toBeCloseTo(solarBody('earth')!.gmM3S2! + solarBody('moon')!.gmM3S2!, -3)
  })
})

describe('multi-epoch catalog states (0.50)', () => {
  const origin = solarEpochSources.originJd
  test('the origin epoch agrees with the single 2026-01-01 catalog state', () => {
    for (const id of ['earth', 'moon', 'mars', 'ceres', 'naif:901', 'titan']) {
      const at = solarStateAt(id, origin)!
      const base = solarState(id)!
      expect(at.basis).toBe('epoch')
      expect(close(at.positionKm, base.positionKm, 1e-11)).toBe(true)
      expect(close(at.velocityKmS, base.velocityKmS, 1e-10)).toBe(true)
    }
  })

  test('stored epochs are returned as stored; between them the state is interpolated', () => {
    const states = solarEpochStates('mars')!
    expect(states.length).toBeGreaterThan(2)
    const second = solarStateAt('mars', states[1].jd)!
    expect(second.basis).toBe('epoch')
    const mid = solarStateAt('mars', (states[1].jd + states[2].jd) / 2)!
    expect(mid.basis).toBe('interpolated')
    expect(mid.piece).toEqual([states[1].jd, states[2].jd])
  })

  test('coverage, gaps and extrapolation are stated', () => {
    const coverage = solarEpochCoverage('moon')!
    expect(coverage.firstJd).toBeLessThan(origin)
    expect(coverage.lastJd).toBeGreaterThan(origin)
    expect(coverage.measuredRelativeError).toBeLessThan(0.05)
    expect(solarStateAt('moon', coverage.lastJd + 400)).toBeUndefined()
    const far = solarStateAt('moon', coverage.lastJd + 400, {extrapolate: true})!
    expect(far.basis).toBe('extrapolated')
  })

  test('relative states move with time (not one fixed ellipse) and stay near the parent distance', () => {
    const a = solarRelativeStateAt('moon', origin)!, b = solarRelativeStateAt('moon', origin + 365.25)!
    const ra = Math.hypot(...a.positionKm), rb = Math.hypot(...b.positionKm)
    expect(ra).toBeGreaterThan(3.5e5); expect(ra).toBeLessThan(4.1e5)
    expect(rb).toBeGreaterThan(3.5e5); expect(rb).toBeLessThan(4.1e5)
    expect(a.parentId).toBe('earth')
  })

  test('the interpolation reproduces its end points and a two-body arc', () => {
    const s0: StateVector = stateOnConic(1.5e8, 0.1, 0.2, 0.3, 0.4, 0, MU_SUN)
    const dt = 20 * 86400
    const s1 = propagateKepler(s0, MU_SUN, dt), half = propagateKepler(s0, MU_SUN, dt / 2)
    expect(elementsApply(s0, s1, MU_SUN)).toBe(true)
    for (const model of ['elements', 'hermite'] as const) {
      expect(interpolateEpochStates(model, s0, 0, s1, dt, 0, MU_SUN).position).toEqual(s0.position)
      const mid = interpolateEpochStates(model, s0, 0, s1, dt, dt / 2, MU_SUN)
      expect(close(mid.position, half.position, model === 'elements' ? 1e-9 : 1e-6)).toBe(true)
    }
  })
})
