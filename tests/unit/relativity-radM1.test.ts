// Grey relativistic radiation moments (M1) transport and conservative matter-radiation source exchange
// (src/physics/relativity/radM1*.ts). Verifies:
//   • M1 closure identities, trace, limits, exact Levermore Lorentz invariance and rest-frame decomposition,
//   • 4D covariant R^{μν} tracelessness, Valencia/Killing fluxes, geometric sources and exact characteristic speeds,
//   • orthonormal-frame GRMHD tetrad round-trips and covariant radiation four-force G^μ,
//   • implicit stiff source solver (fixed background & coupled conservative magnetized GRMHD) across κΔt ∈ [0, 1e12],
//   • Tolman–Ehrenfest equilibrium (Rindler & Schwarzschild) and exact Schwarzschild radial luminosity,
//   • 1D M1 transport & coupled GRMHD+M1 limits, discrete conservation budgets, and 2nd-order convergence.

import {expect, test} from 'bun:test'
import {idealGasEos, primitiveToConserved} from '../../src/physics/relativity/grmhd'
import type {GrmhdPrimitive} from '../../src/physics/relativity/grmhd'
import {
  createMetricSample, customMetric, kerrSchildSchwarzschildMetric, minkowskiMetric, rindlerMetric, schwarzschildMetric,
} from '../../src/physics/relativity/grmhdMetric'
import type {GrmhdMetric} from '../../src/physics/relativity/grmhdMetric'
import {
  comovingToEulerianRadiation, constantOpacityModel, coupleGrmhdRadiationSource, CoupledGrmhdRadM11D,
  eulerianToComovingRadiation, grmhdConservedToOrthonormal, grmhdOrthonormalFromPrimitive,
  grmhdOrthonormalToConserved, grmhdOrthonormalToPrimitive, grmhdPrimitiveFromOrthonormal,
  grmhdPrimitiveToOrthonormal, isRealizableRadiation, kramersOpacityModel, lorentzBoost4Vector,
  m1EddingtonFactor, m1PressureTensor, m1RadiationRestVelocity, massOpacityModel,
  RadM11D, radConservedToOrthonormal, RadM1Error, radM1CharacteristicSpeeds, radM1MomentumSource,
  radM1StressEnergy, radM1ToFlux, radOrthonormalToConserved, radiationFourForceComoving,
  radiationFourForceCoordinate, radiationFourForceOrthonormal, solveImplicitCoupledSource,
  solveImplicitRadiationSource, thermalEquilibriumTemperature,
} from '../../src/physics/relativity'
import type {RadM1Moments, RadM1Velocity} from '../../src/physics/relativity'
import {lcg as rng} from '../fixtures/random'

const eos53 = idealGasEos(5 / 3)
const eos43 = idealGasEos(4 / 3)
const errCode = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof RadM1Error ? e.code : String(e) } return 'none' }

const metrics: [string, GrmhdMetric, number][] = [
  ['minkowski', minkowskiMetric(), 1],
  ['rindler', rindlerMetric(1.3), 2.1],
  ['schwarzschild', schwarzschildMetric(1), 3.4],
  ['kerr-schild', kerrSchildSchwarzschildMetric(1), 1.7],
  ['stretched', customMetric({
    alpha: x => 1 + 0.2 * Math.sin(x),
    betaX: x => 0.3 * Math.cos(2 * x),
    gammaXX: x => 1.5 + Math.sin(x),
    gammaYY: x => 2 + Math.cos(x),
    gammaZZ: x => 0.7 + 0.1 * x * x,
  }), 0.8],
]

// ---------------------------------------------------------------------------
// 1. M1 Closure Identities, Lorentz Invariance, Covariant Tensor & Eigenvalues
// ---------------------------------------------------------------------------

test('M1 Eddington factors, pressure tensor trace, isotropic and free-streaming limits', () => {
  expect(m1EddingtonFactor(0, 'levermore')).toBeCloseTo(1 / 3, 15)
  expect(m1EddingtonFactor(1, 'levermore')).toBeCloseTo(1, 15)
  expect(m1EddingtonFactor(0, 'minerbo')).toBeCloseTo(1 / 3, 15)
  expect(m1EddingtonFactor(1, 'minerbo')).toBeCloseTo(1, 15)
  expect(m1EddingtonFactor(0.7, 'eddington')).toBeCloseTo(1 / 3, 15)

  // Exact analytic Levermore check at β_R = 1/2 ⇒ f = 8/13, χ = 7/13
  expect(m1EddingtonFactor(8 / 13, 'levermore')).toBeCloseTo(7 / 13, 15)

  // Pressure tensor trace = E and smooth at f = 0 and f = 1 − 1e-14 (no 0/0 or cancellation)
  for (const closure of ['levermore', 'minerbo', 'eddington'] as const) {
    const iso = m1PressureTensor({E: 2.5, fx: 0, fy: 0, fz: 0}, closure)
    expect(iso.pxx).toBeCloseTo(2.5 / 3, 15)
    expect(iso.pyy).toBeCloseTo(2.5 / 3, 15)
    expect(iso.pzz).toBeCloseTo(2.5 / 3, 15)
    expect(iso.pxy).toBe(0)

    const nearBeam: RadM1Moments = {E: 3, fx: 3 * (1 - 1e-14), fy: 0, fz: 0}
    const pBeam = m1PressureTensor(nearBeam, closure)
    expect(pBeam.pxx + pBeam.pyy + pBeam.pzz).toBeCloseTo(3, 14)
    if (closure !== 'eddington') {
      expect(pBeam.pxx).toBeCloseTo(3, 12)
      expect(pBeam.pyy).toBeLessThan(1e-12)
    }
  }
})

test('Levermore M1 is strictly Lorentz-invariant and matches isotropic radiation rest frame up to W ≈ 20', () => {
  const next = rng(42)
  let worstClosure = 0, worstRoundTrip = 0, worstRest = 0
  for (let n = 0; n < 200; n++) {
    const E = Math.exp(4 * next() - 2)
    const f = n % 5 === 0 ? 0.995 : 0.95 * next()
    const d1 = next() - 0.5, d2 = next() - 0.5, d3 = next() - 0.5
    const dn = Math.hypot(d1, d2, d3)
    const m: RadM1Moments = {E, fx: E * f * d1 / dn, fy: E * f * d2 / dn, fz: E * f * d3 / dn}

    // Verify rest-frame decomposition R^(a)(b) = (4/3) E_R u_R^a u_R^b + (1/3) E_R η^{ab}
    const rest = m1RadiationRestVelocity(m)
    const P = m1PressureTensor(m, 'levermore')
    const g2 = rest.lorentz * rest.lorentz, er = rest.restEnergy
    worstRest = Math.max(
      worstRest,
      Math.abs((4 / 3) * er * g2 - er / 3 - m.E) / m.E,
      Math.abs((4 / 3) * er * g2 * rest.bx - m.fx) / m.E,
      Math.abs((4 / 3) * er * g2 * rest.bx * rest.bx + er / 3 - P.pxx) / m.E,
      Math.abs((4 / 3) * er * g2 * rest.bx * rest.by - P.pxy) / m.E,
    )

    // Boost by random 3D fluid velocity (including W ≈ 20)
    const speed = n % 4 === 0 ? 0.9985 : 0.85 * next()
    const v1 = next() - 0.5, v2 = next() - 0.5, v3 = next() - 0.5
    const vn = Math.hypot(v1, v2, v3)
    const v: RadM1Velocity = {vx: speed * v1 / vn, vy: speed * v2 / vn, vz: speed * v3 / vn}

    const com = eulerianToComovingRadiation(m, v, 'levermore')
    expect(isRealizableRadiation(com.moments)).toBe(true)
    // Lorentz invariance: Levermore closure applied in comoving frame MUST equal boosted P tensor!
    const pComDirect = m1PressureTensor(com.moments, 'levermore')
    const sc = com.moments.E
    worstClosure = Math.max(
      worstClosure,
      Math.abs(com.pressure.pxx - pComDirect.pxx) / sc,
      Math.abs(com.pressure.pxy - pComDirect.pxy) / sc,
      Math.abs(com.pressure.pxz - pComDirect.pxz) / sc,
      Math.abs(com.pressure.pyy - pComDirect.pyy) / sc,
      Math.abs(com.pressure.pyz - pComDirect.pyz) / sc,
      Math.abs(com.pressure.pzz - pComDirect.pzz) / sc,
    )

    // Round-trip back to Eulerian
    const back = comovingToEulerianRadiation(com.moments, v, 'levermore').moments
    worstRoundTrip = Math.max(
      worstRoundTrip,
      Math.abs(back.E - m.E) / m.E,
      Math.abs(back.fx - m.fx) / m.E,
      Math.abs(back.fy - m.fy) / m.E,
      Math.abs(back.fz - m.fz) / m.E,
    )
  }
  expect(worstRest).toBeLessThan(1e-13)
  expect(worstClosure).toBeLessThan(1e-11)
  expect(worstRoundTrip).toBeLessThan(1e-10) // (4W²)² ε_mach conditioning at W ≈ 20, f = 0.995
})

test('4D R^{μν} tracelessness, symmetry, independent Valencia fluxes, and round-trips across 5 metrics', () => {
  const next = rng(19)
  for (const [, metric, x] of metrics) {
    const g = metric.sample(x, createMetricSample())
    const gtt = -(g.alpha ** 2) + g.gammaXX * g.betaX ** 2, gtx = g.gammaXX * g.betaX
    for (let n = 0; n < 30; n++) {
      const E = 0.2 + 5 * next(), f = 0.9 * next()
      const a = next() - 0.5, b = next() - 0.5, c = next() - 0.5, an = Math.hypot(a, b, c)
      const m: RadM1Moments = {E, fx: E * f * a / an, fy: E * f * b / an, fz: E * f * c / an}

      // Conserved round-trip
      const cons = radOrthonormalToConserved(m, g)
      const back = radConservedToOrthonormal(cons, g)
      expect(Math.abs(back.E - m.E) / m.E).toBeLessThan(1e-13)
      expect(Math.abs(back.fx - m.fx) / m.E).toBeLessThan(1e-13)
      expect(Math.abs(back.fy - m.fy) / m.E).toBeLessThan(1e-13)
      expect(Math.abs(back.fz - m.fz) / m.E).toBeLessThan(1e-13)

      // 4D trace g_{μν} R^{μν} = 0 and symmetry
      const R = radM1StressEnergy(m, g)
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(R[i * 4 + j]).toBeCloseTo(R[j * 4 + i]!, 14)
      const trace = gtt * R[0]! + 2 * gtx * R[1]! + g.gammaXX * R[5]! + g.gammaYY * R[10]! + g.gammaZZ * R[15]!
      expect(Math.abs(trace) / E).toBeLessThan(1e-13)

      // Independent closed-form Valencia/Killing flux expressions
      const P = m1PressureTensor(m, 'levermore')
      const flux = radM1ToFlux(m, g)
      const sqx = Math.sqrt(g.gammaXX), sqy = Math.sqrt(g.gammaYY), sqz = Math.sqrt(g.gammaZZ)
      const fFxRef = g.alpha * P.pxx - g.betaX * sqx * m.fx
      const fFyRef = g.alpha * (sqy / sqx) * P.pxy - g.betaX * sqy * m.fy
      const fFzRef = g.alpha * (sqz / sqx) * P.pxz - g.betaX * sqz * m.fz
      const fEkRef = (g.alpha * g.alpha / sqx) * m.fx - g.alpha * g.betaX * m.E - g.betaX * fFxRef
      const tol = 1e-12 * (1 + E)
      expect(Math.abs(flux.eK - fEkRef)).toBeLessThan(tol)
      expect(Math.abs(flux.fx - fFxRef)).toBeLessThan(tol)
      expect(Math.abs(flux.fy - fFyRef)).toBeLessThan(tol)
      expect(Math.abs(flux.fz - fFzRef)).toBeLessThan(tol)
    }
  }
})

test('Levermore M1 characteristic speeds match exact 4×4 numerical flux Jacobian eigenvalues and horizon trapping', () => {
  const flat = createMetricSample()
  // Limits
  const iso = radM1CharacteristicSpeeds({E: 1, fx: 0, fy: 0, fz: 0}, flat)
  expect(iso.plus).toBeCloseTo(1 / Math.sqrt(3), 14)
  expect(iso.minus).toBeCloseTo(-1 / Math.sqrt(3), 14)
  expect(iso.contact).toBe(0)

  const beamP = radM1CharacteristicSpeeds({E: 1, fx: 1, fy: 0, fz: 0}, flat)
  expect(beamP.plus).toBeCloseTo(1, 14); expect(beamP.minus).toBeCloseTo(1, 14); expect(beamP.contact).toBeCloseTo(1, 14)

  const beamM = radM1CharacteristicSpeeds({E: 1, fx: -1, fy: 0, fz: 0}, flat)
  expect(beamM.plus).toBeCloseTo(-1, 14); expect(beamM.minus).toBeCloseTo(-1, 14)

  const beamPerp = radM1CharacteristicSpeeds({E: 1, fx: 0, fy: 1, fz: 0}, flat)
  expect(beamPerp.plus).toBeCloseTo(0, 14); expect(beamPerp.minus).toBeCloseTo(0, 14)

  // Inside Kerr–Schild event horizon (r = 1.5 < 2M = 2): ALL radiation characteristics point inward (< 0)
  const gInside = kerrSchildSchwarzschildMetric(1).sample(1.5, createMetricSample())
  const trapped = radM1CharacteristicSpeeds({E: 1, fx: 1, fy: 0, fz: 0}, gInside)
  expect(trapped.plus).toBeLessThan(0)
  expect(trapped.minus).toBeLessThan(0)

  // Exact eigenvalue check det(J − λI) = 0 against numerical 4×4 Jacobian for oblique 3D fluxes
  const det4 = (M: number[][]): number => {
    const a = M.map(r => r.slice())
    let det = 1
    for (let c = 0; c < 4; c++) {
      let piv = c
      for (let r = c + 1; r < 4; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[piv]![c]!)) piv = r
      if (piv !== c) { [a[c], a[piv]] = [a[piv]!, a[c]!]; det = -det }
      const d = a[c]![c]!
      if (Math.abs(d) < 1e-15) return 0
      det *= d
      for (let r = c + 1; r < 4; r++) {
        const f = a[r]![c]! / d
        for (let k = c + 1; k < 4; k++) a[r]![k] = a[r]![k]! - f * a[c]![k]!
      }
    }
    return det
  }

  const fluxVec = (u: number[]) => {
    const m: RadM1Moments = {E: u[0]!, fx: u[1]!, fy: u[2]!, fz: u[3]!}
    const P = m1PressureTensor(m, 'levermore')
    return [m.fx, P.pxx, P.pxy, P.pxz]
  }
  const next = rng(101)
  for (let n = 0; n < 20; n++) {
    const E = 1.5, f = 0.2 + 0.7 * next()
    const a = next() - 0.5, b = next() - 0.5, c = next() - 0.5, an = Math.hypot(a, b, c)
    const u = [E, E * f * a / an, E * f * b / an, E * f * c / an]
    const h = 1e-6
    const J: number[][] = Array.from({length: 4}, () => [0, 0, 0, 0])
    for (let col = 0; col < 4; col++) {
      const up = u.slice(), um = u.slice()
      up[col] = u[col]! + h; um[col] = u[col]! - h
      const fp = fluxVec(up), fm = fluxVec(um)
      for (let row = 0; row < 4; row++) J[row]![col] = (fp[row]! - fm[row]!) / (2 * h)
    }
    const sp = radM1CharacteristicSpeeds({E: u[0]!, fx: u[1]!, fy: u[2]!, fz: u[3]!}, flat)
    for (const lam of [sp.orthonormalMinus, sp.orthonormalContact, sp.orthonormalPlus]) {
      const M = J.map((r, i) => r.map((v, j) => (i === j ? v - lam : v)))
      expect(Math.abs(det4(M))).toBeLessThan(1e-7)
    }
  }
})

// ---------------------------------------------------------------------------
// 2. Orthonormal-Frame GRMHD Interface & Covariant Radiation Four-Force G^μ
// ---------------------------------------------------------------------------

test('orthonormal-frame GRMHD tetrad interface matches grmhd.ts across 5 metrics', () => {
  const next = rng(77)
  let worst = 0
  for (const [, metric, x] of metrics) {
    const g = metric.sample(x, createMetricSample())
    for (let n = 0; n < 40; n++) {
      const speed = n % 4 === 0 ? 0.99 : 0.7 * next()
      const a = next() - 0.5, b = next() - 0.5, c = next() - 0.5, an = Math.hypot(a, b, c)
      const p: GrmhdPrimitive = {
        rho: Math.exp(3 * next() - 1.5), p: Math.exp(3 * next() - 1.5),
        vx: speed * a / an / Math.sqrt(g.gammaXX), vy: speed * b / an / Math.sqrt(g.gammaYY), vz: speed * c / an / Math.sqrt(g.gammaZZ),
        bx: 2 * (next() - 0.5), by: 2 * (next() - 0.5), bz: 2 * (next() - 0.5),
      }
      const cCoord = primitiveToConserved(p, g, eos53)
      const pOrtho = grmhdPrimitiveToOrthonormal(p, g)
      const cOrthoFromCoord = grmhdConservedToOrthonormal(cCoord, g)
      const cOrthoFromPrim = grmhdOrthonormalFromPrimitive(pOrtho, eos53)
      const sc = cOrthoFromPrim.D + cOrthoFromPrim.tau
      worst = Math.max(
        worst,
        Math.abs(cOrthoFromCoord.D - cOrthoFromPrim.D) / sc,
        Math.abs(cOrthoFromCoord.tau - cOrthoFromPrim.tau) / sc,
        Math.abs(cOrthoFromCoord.sx - cOrthoFromPrim.sx) / sc,
        Math.abs(cOrthoFromCoord.sy - cOrthoFromPrim.sy) / sc,
        Math.abs(cOrthoFromCoord.sz - cOrthoFromPrim.sz) / sc,
      )
      const cBack = grmhdOrthonormalToConserved(cOrthoFromPrim, g)
      expect(Math.abs(cBack.e - cCoord.e) / (1 + Math.abs(cCoord.e))).toBeLessThan(1e-12)
      const rec = grmhdPrimitiveFromOrthonormal(cOrthoFromPrim, eos53)
      expect(rec.ok).toBe(true)
      if (rec.ok) {
        const pBack = grmhdOrthonormalToPrimitive(rec.primitive, g)
        expect(Math.abs(pBack.rho - p.rho) / p.rho).toBeLessThan(1e-9)
        expect(Math.abs(pBack.p - p.p) / p.p).toBeLessThan(1e-9)
      }
    }
  }
  expect(worst).toBeLessThan(1e-12)
})

test('covariant radiation four-force G^μ agrees between Eulerian and comoving frames and vanishes at equilibrium', () => {
  const next = rng(55)
  for (let n = 0; n < 40; n++) {
    const E = 0.5 + 3 * next(), f = 0.85 * next()
    const d1 = next() - 0.5, d2 = next() - 0.5, d3 = next() - 0.5, dn = Math.hypot(d1, d2, d3)
    const m: RadM1Moments = {E, fx: E * f * d1 / dn, fy: E * f * d2 / dn, fz: E * f * d3 / dn}
    const speed = n % 5 === 0 ? 0.99 : 0.7 * next()
    const v1 = next() - 0.5, v2 = next() - 0.5, v3 = next() - 0.5, vn = Math.hypot(v1, v2, v3)
    const v: RadM1Velocity = {vx: speed * v1 / vn, vy: speed * v2 / vn, vz: speed * v3 / vn}
    const op = {kappaA: 2 * next(), kappaS: 3 * next(), equilibriumEnergy: 2 * next(), extraEmissivity: 0.5 * next()}

    const gOrtho = radiationFourForceOrthonormal(m, v, op)
    const com = eulerianToComovingRadiation(m, v).moments
    const gCom = radiationFourForceComoving(com, op)
    const gBoosted = lorentzBoost4Vector(gCom[0], gCom[1], gCom[2], gCom[3], v)
    const sc = Math.max(1, Math.hypot(...gBoosted))
    for (let k = 0; k < 4; k++) expect(Math.abs(gOrtho[k]! - gBoosted[k]!) / sc).toBeLessThan(1e-11)

    // Covariant contraction −u_a G^a = G̃^(0)
    const W = 1 / Math.sqrt(1 - speed * speed)
    const uDotG = W * (gOrtho[0] - v.vx * gOrtho[1] - v.vy * gOrtho[2] - v.vz * gOrtho[3])
    expect(Math.abs(uDotG - gCom[0]) / sc).toBeLessThan(1e-11)
  }

  // LTE equilibrium (Ẽ = E_eq, F̃ = 0) at relativistic velocity ⇒ G^μ = 0 identically
  const vRel: RadM1Velocity = {vx: 0.6, vy: -0.4, vz: 0.2}
  const eqMoments = comovingToEulerianRadiation({E: 2.3, fx: 0, fy: 0, fz: 0}, vRel).moments
  const gEq = radiationFourForceOrthonormal(eqMoments, vRel, {kappaA: 100, kappaS: 500, equilibriumEnergy: 2.3})
  for (let k = 0; k < 4; k++) expect(Math.abs(gEq[k]!)).toBeLessThan(1e-11)

  // Coordinate four-force consistency on Kerr–Schild
  const gKS = kerrSchildSchwarzschildMetric(1).sample(2.5, createMetricSample())
  const vCoord: RadM1Velocity = {vx: -0.2 / Math.sqrt(gKS.gammaXX), vy: 0.1 / Math.sqrt(gKS.gammaYY), vz: 0}
  const srcCoord = radiationFourForceCoordinate({E: 2, fx: 0.7, fy: -0.3, fz: 0.1}, vCoord, gKS, {kappaA: 1.5, kappaS: 2.5, equilibriumEnergy: 1.2})
  // Check d(eK)/dt = α d(Ê)/dt − β^x d(F_x)/dt ⇒ srcCoord.eK = α² Ĝ^(0) − α β^x √γ_xx Ĝ^(1)
  const vHat: RadM1Velocity = {vx: vCoord.vx * Math.sqrt(gKS.gammaXX), vy: vCoord.vy * Math.sqrt(gKS.gammaYY), vz: 0}
  const gHat = radiationFourForceOrthonormal({E: 2, fx: 0.7, fy: -0.3, fz: 0.1}, vHat, {kappaA: 1.5, kappaS: 2.5, equilibriumEnergy: 1.2})
  expect(srcCoord.eK).toBeCloseTo(gKS.alpha * gKS.alpha * gHat[0] - gKS.alpha * gKS.betaX * Math.sqrt(gKS.gammaXX) * gHat[1], 13)
  expect(srcCoord.fx).toBeCloseTo(gKS.alpha * Math.sqrt(gKS.gammaXX) * gHat[1], 13)
})

// ---------------------------------------------------------------------------
// 3. Implicit Stiff Source Solver (Fixed Background & Fully Coupled GRMHD)
// ---------------------------------------------------------------------------

test('implicit fixed-background source solver: exact static formula and extreme stiff limit κΔt = 1e12', () => {
  // Static closed-form exactness
  const m0: RadM1Moments = {E: 10, fx: 4, fy: -2, fz: 1}
  const op = {kappaA: 3, kappaS: 7, equilibriumEnergy: 1.5}
  const dt = 0.8
  const st = solveImplicitRadiationSource(m0, {vx: 0, vy: 0, vz: 0}, op, dt)
  expect(st.moments.E).toBeCloseTo((10 + 3 * dt * 1.5) / (1 + 3 * dt), 14)
  expect(st.moments.fx).toBeCloseTo(4 / (1 + 10 * dt), 14)
  expect(st.moments.fy).toBeCloseTo(-2 / (1 + 10 * dt), 14)

  // Moving relativistic fluid (W ≈ 3.2) across stiffness κΔt = 1e-2 .. 1e12
  const vRel: RadM1Velocity = {vx: 0.8, vy: -0.4, vz: 0.3}
  const W = 1 / Math.sqrt(1 - (0.8 ** 2 + 0.4 ** 2 + 0.3 ** 2))
  for (const stiffness of [1e-2, 1, 1e2, 1e6, 1e12]) {
    const res = solveImplicitRadiationSource(m0, vRel, {kappaA: stiffness, kappaS: 2 * stiffness, equilibriumEnergy: 2.0}, 1.0)
    expect(isRealizableRadiation(res.moments)).toBe(true)
    expect(Math.abs(res.moments.E - m0.E - res.fourForce[0]) / Math.max(res.moments.E, m0.E)).toBeLessThan(1e-14)
    expect(Math.abs(res.moments.fx - m0.fx - res.fourForce[1]) / Math.max(res.moments.E, m0.E)).toBeLessThan(1e-14)
    // Explicit evaluation of Ĝ(U^{n+1}) loses digits to κ·(E_eq − Ẽ) cancellation at κΔt ≫ 1 (O(W² κΔt·ε_mach))
    const gCheck = radiationFourForceOrthonormal(res.moments, vRel, {kappaA: stiffness, kappaS: 2 * stiffness, equilibriumEnergy: 2.0})
    const tolCheck = Math.max(1e-10, stiffness * 1e-13)
    expect(Math.abs(res.moments.E - m0.E - gCheck[0]) / Math.max(res.moments.E, m0.E, Math.abs(gCheck[0]))).toBeLessThan(tolCheck)
    expect(Math.abs(res.moments.fx - m0.fx - gCheck[1]) / Math.max(res.moments.E, m0.E, Math.abs(gCheck[1]))).toBeLessThan(tolCheck)
  }
  // At κΔt = 1e12, comoving state must hit exact LTE (Ẽ = E_eq, F̃ = 0) and Eulerian matches boosted isotropic!
  const stiffEq = solveImplicitRadiationSource(m0, vRel, {kappaA: 1e12, kappaS: 1e12, equilibriumEnergy: 2.0}, 1.0)
  expect(Math.abs(stiffEq.comoving.E - 2.0) / 2.0).toBeLessThan(1e-10)
  expect(Math.hypot(stiffEq.comoving.fx, stiffEq.comoving.fy, stiffEq.comoving.fz) / 2.0).toBeLessThan(1e-10)
  expect(stiffEq.moments.E).toBeCloseTo(((4 * W * W - 1) / 3) * 2.0, 9)
  expect(stiffEq.moments.fx).toBeCloseTo((4 / 3) * W * W * 2.0 * vRel.vx, 9)

  // Pure scattering stiff limit (κ_a = 0, κ_s Δt = 1e12): F̃ → 0 and Ẽ → Ê^n − v̂·F̂^n!
  const scat = solveImplicitRadiationSource(m0, vRel, {kappaA: 0, kappaS: 1e12, equilibriumEnergy: 0}, 1.0)
  const expectedEtilde = m0.E - (vRel.vx * m0.fx + vRel.vy * m0.fy + vRel.vz * m0.fz)
  expect(Math.abs(scat.comoving.E - expectedEtilde) / expectedEtilde).toBeLessThan(1e-10)
  expect(Math.hypot(scat.comoving.fx, scat.comoving.fy, scat.comoving.fz) / expectedEtilde).toBeLessThan(1e-10)
})

test('coupled conservative implicit source: exact LTE quartic, pure scattering drag, Kramers opacity, and curved GRMHD', () => {
  // (a) Static thermal equilibration: both radiation-dominated (E ≫ e_gas) and gas-dominated (E ≪ e_gas)
  const thermal = constantOpacityModel({kappaA: 1e10, kappaS: 0, radiationConstant: 1.5, temperatureScale: 1})
  for (const [pInit, eInit] of [[0.01, 50], [20, 1e-4]] as const) {
    const matter = {rho: 2, p: pInit, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}
    const rad: RadM1Moments = {E: eInit, fx: 0, fy: 0, fz: 0}
    const res = solveImplicitCoupledSource(matter, rad, eos53, thermal, 1.0)
    const totE = pInit / (eos53.gamma - 1) + eInit
    const tExact = thermalEquilibriumTemperature(2, totE, eos53, thermal)
    expect(Math.abs(res.temperature - tExact) / tExact).toBeLessThan(1e-9)
    expect(Math.abs(res.comovingRadiation.E - 1.5 * tExact ** 4) / (1.5 * tExact ** 4)).toBeLessThan(1e-9)
    expect(res.energyConservationError).toBeLessThan(1e-12)
  }

  // (b) Pure scattering radiative drag on magnetized gas: radiation accelerates gas, 2nd law heats gas, exact conservation
  const pureScat = massOpacityModel({kappaAMass: 0, kappaSMass: 1e6, radiationConstant: 1})
  const magGas = {rho: 1.5, p: 0.2, vx: 0, vy: 0, vz: 0, bx: 0.3, by: -0.5, bz: 0.2}
  const beam: RadM1Moments = {E: 3.0, fx: 2.4, fy: -0.6, fz: 0.3}
  const drag = solveImplicitCoupledSource(magGas, beam, eos43, pureScat, 1.0)
  expect(drag.matter.vx).toBeGreaterThan(0.1)
  expect(drag.matter.vy).toBeLessThan(0)
  expect(drag.matter.p).toBeGreaterThan(magGas.p) // 2nd law: inelastic drag heats gas
  expect(Math.hypot(drag.comovingRadiation.fx, drag.comovingRadiation.fy, drag.comovingRadiation.fz) / drag.comovingRadiation.E).toBeLessThan(1e-5)
  expect(drag.energyConservationError).toBeLessThan(1e-12)
  expect(drag.momentumConservationError).toBeLessThan(1e-12)

  // (c) Kramers temperature-dependent opacity κ_a = κ_0 ρ² T^(-7/2)
  const kramers = kramersOpacityModel({kappa0: 5, kappaSMass: 2, radiationConstant: 0.8})
  const kRes = solveImplicitCoupledSource(
    {rho: 1.2, p: 0.8, vx: 0.3, vy: -0.1, vz: 0.15, bx: 0.1, by: 0.2, bz: -0.1},
    {E: 4.0, fx: -1.5, fy: 0.8, fz: -0.4},
    eos53, kramers, 2.5,
  )
  expect(kRes.energyConservationError).toBeLessThan(1e-12)
  expect(kRes.momentumConservationError).toBeLessThan(1e-12)

  // (d) Turnkey GRMHD coordinate-basis interface across all 5 curved/shifted metrics
  const model = massOpacityModel({kappaAMass: 20, kappaSMass: 40, radiationConstant: 1.0})
  for (const [, metric, x] of metrics) {
    const g = metric.sample(x, createMetricSample())
    const prim: GrmhdPrimitive = {
      rho: 1.4, p: 0.6,
      vx: 0.25 / Math.sqrt(g.gammaXX), vy: -0.15 / Math.sqrt(g.gammaYY), vz: 0.1 / Math.sqrt(g.gammaZZ),
      bx: 0.2 / Math.sqrt(g.gammaXX), by: -0.3 / Math.sqrt(g.gammaYY), bz: 0.15 / Math.sqrt(g.gammaZZ),
    }
    const mCons = primitiveToConserved(prim, g, eos53)
    const rCons = radOrthonormalToConserved({E: 3.5, fx: -1.8, fy: 0.7, fz: -0.3}, g)
    const coupled = coupleGrmhdRadiationSource(mCons, rCons, g, eos53, model, 0.5)
    expect(coupled.matter.D).toBeCloseTo(mCons.D, 14)
    expect(coupled.matter.bx).toBeCloseTo(mCons.bx, 14)
    expect(coupled.matter.by).toBeCloseTo(mCons.by, 14)
    expect(coupled.matter.bz).toBeCloseTo(mCons.bz, 14)
    expect(coupled.killingEnergyConservationError).toBeLessThan(1e-11)
    expect(coupled.momentumConservationError).toBeLessThan(1e-11)
  }
})

test('implicit coupled source temporal convergence (1st-order backward Euler)', () => {
  const thermal = constantOpacityModel({kappaA: 2.0, kappaS: 1.5, radiationConstant: 1.2})
  const m0 = {rho: 1.0, p: 0.5, vx: 0.35, vy: -0.1, vz: 0, bx: 0, by: 0, bz: 0}
  const r0: RadM1Moments = {E: 3.0, fx: -1.2, fy: 0.4, fz: 0}
  const T = 0.6
  const run = (steps: number) => {
    let m = {...m0}, r = {...r0}
    const dt = T / steps
    for (let s = 0; s < steps; s++) {
      const out = solveImplicitCoupledSource(m, r, eos53, thermal, dt)
      m = out.matter; r = out.radiation
    }
    return {m, r}
  }
  const sols = [20, 40, 80, 160, 320].map(run)
  const diffs = [0, 1, 2, 3].map(i =>
    Math.abs(sols[i]!.r.E - sols[i + 1]!.r.E) / sols[i + 1]!.r.E
    + Math.abs(sols[i]!.m.p - sols[i + 1]!.m.p) / sols[i + 1]!.m.p,
  )
  // Self-convergence ratio → 2 (1st-order backward Euler) with zero finite-reference bias
  const orders = [0, 1, 2].map(i => Math.log2(diffs[i]! / diffs[i + 1]!))
  for (const order of orders) expect(order).toBeGreaterThan(0.95)
  expect(orders[2]!).toBeLessThan(1.06)
})

// ---------------------------------------------------------------------------
// 4. Curved-Spacetime Equilibria: Tolman–Ehrenfest & Schwarzschild Luminosity
// ---------------------------------------------------------------------------

test('Tolman–Ehrenfest equilibrium (α⁴ Ê = const) is exact pointwise and converges at 2nd order in Rindler & Schwarzschild', () => {
  for (const [metric, xMin, xMax] of [
    [rindlerMetric(1.0), 1.0, 3.0],
    [schwarzschildMetric(1.0), 3.0, 7.0],
  ] as const) {
    // Pointwise check: ∂_x(√γ f_{F_x}) − √γ s_geom = 0 for isotropic α⁴ Ê = E0
    const E0 = 2.0, h = 1e-4
    const xTest = 0.5 * (xMin + xMax)
    const fluxFx = (x: number) => {
      const g = metric.sample(x, createMetricSample())
      const sg = Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
      const E = E0 / (g.alpha ** 4)
      return sg * radM1ToFlux({E, fx: 0, fy: 0, fz: 0}, g).fx
    }
    const gMid = metric.sample(xTest, createMetricSample())
    const sgMid = Math.sqrt(gMid.gammaXX * gMid.gammaYY * gMid.gammaZZ)
    const srcMid = sgMid * radM1MomentumSource({E: E0 / (gMid.alpha ** 4), fx: 0, fy: 0, fz: 0}, gMid)
    const dFlux = (fluxFx(xTest + h) - fluxFx(xTest - h)) / (2 * h)
    expect(Math.abs(dFlux - srcMid) / (1 + Math.abs(srcMid))).toBeLessThan(1e-7)

    // (a) Optically thin (κ = 0) evolution: Tolman–Ehrenfest equilibrium converges at ~2nd order in Δx
    const eqState = (x: number): RadM1Moments => {
      const g = metric.sample(x, createMetricSample())
      return {E: E0 / (g.alpha ** 4), fx: 0, fy: 0, fz: 0}
    }
    const errs: number[] = []
    for (const cells of [24, 48, 96]) {
      const sim = new RadM11D({
        metric, xMin, xMax, cells,
        boundary: {left: {kind: 'fixed', state: eqState}, right: {kind: 'fixed', state: eqState}},
        integrator: 'imex-ars2',
      })
      sim.initialize(eqState)
      sim.advanceTo(0.2)
      let num = 0, den = 0
      const xs = sim.x
      for (let c = 0; c < cells; c++) {
        const ref = eqState(xs[c]!).E, got = sim.moments(c).E
        num += (got - ref) ** 2; den += ref * ref
      }
      errs.push(Math.sqrt(num / den))
      for (const r of sim.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
    }
    const order = Math.log2(errs[1]! / errs[2]!)
    expect(errs[2]!).toBeLessThan(2e-4)
    expect(order).toBeGreaterThan(1.8)

    // (b) Optically thick AP evolution (κ = 500, τ_cell ≫ 1): well-balanced α⁴ Ẽ diffusion keeps equilibrium to < 1e-5
    const thick = new RadM11D({
      metric, xMin, xMax, cells: 32,
      background: x => ({vx: 0, vy: 0, vz: 0, kappaA: 500, kappaS: 500, equilibriumEnergy: eqState(x).E}),
      boundary: {left: {kind: 'fixed', state: eqState}, right: {kind: 'fixed', state: eqState}},
      integrator: 'imex-ars2',
    })
    thick.initialize(eqState)
    thick.advanceTo(0.2)
    let tNum = 0, tDen = 0
    for (let c = 0; c < 32; c++) {
      const ref = eqState(thick.x[c]!).E, got = thick.moments(c).E
      tNum += (got - ref) ** 2; tDen += ref * ref
    }
    expect(Math.sqrt(tNum / tDen)).toBeLessThan(1e-5)
    for (const r of thick.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
  }
})

test('exact steady radial outgoing luminosity in Schwarzschild spacetime: ∂_r(√γ f) − √γ s = 0', () => {
  const metric = schwarzschildMetric(1), L0 = 5.0, h = 1e-4
  const stateAt = (r: number): RadM1Moments => {
    const f = 1 - 2 / r
    const E = L0 / (r * r * f)
    return {E, fx: E, fy: 0, fz: 0} // exact outgoing null beam
  }
  const fluxAt = (r: number) => {
    const g = metric.sample(r, createMetricSample())
    const sg = Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
    const fl = radM1ToFlux(stateAt(r), g)
    return [sg * fl.eK, sg * fl.fx]
  }
  for (const r of [2.5, 4.0, 8.0]) {
    const g = metric.sample(r, createMetricSample())
    const sg = Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
    const fp = fluxAt(r + h), fm = fluxAt(r - h)
    const src = sg * radM1MomentumSource(stateAt(r), g)
    expect(Math.abs((fp[0]! - fm[0]!) / (2 * h))).toBeLessThan(1e-7)
    expect(Math.abs((fp[1]! - fm[1]!) / (2 * h) - src) / Math.abs(src)).toBeLessThan(1e-6)
  }
})

// ---------------------------------------------------------------------------
// 5. 1D M1 Transport Limits, Conservation Budgets & 2nd-Order Convergence
// ---------------------------------------------------------------------------

test('optically thin linear radiation acoustic wave propagates at c/√3 with 2nd-order convergence', () => {
  const flat = minkowskiMetric(), k = 2 * Math.PI, c0 = 1 / Math.sqrt(3), amp = 1e-4, E0 = 1.0
  const exact = (x: number, t: number): RadM1Moments => {
    const phase = k * (x - c0 * t)
    return {E: E0 + amp * Math.cos(phase), fx: c0 * amp * Math.cos(phase), fy: 0, fz: 0}
  }
  const tEnd = 0.25 / c0 // quarter period
  const errs: number[] = []
  for (const cells of [32, 64, 128]) {
    const sim = new RadM11D({
      metric: flat, xMin: 0, xMax: 1, cells,
      boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}},
      reconstruction: 'mc', riemann: 'hll', integrator: 'imex-ars2',
    })
    sim.initialize(x => exact(x, 0))
    sim.advanceTo(tEnd)
    const xs = sim.x, E = sim.profile('E')
    let s2 = 0
    for (let c = 0; c < cells; c++) s2 += (E[c]! - exact(xs[c]!, tEnd).E) ** 2
    errs.push(Math.sqrt(s2 / cells) / amp)
    for (const r of sim.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
  }
  const order1 = Math.log2(errs[0]! / errs[1]!)
  const order2 = Math.log2(errs[1]! / errs[2]!)
  expect(order1).toBeGreaterThan(1.7)
  expect(order2).toBeGreaterThan(1.8)
  expect(errs[2]!).toBeLessThan(5e-3)
})

test('optically thin free-streaming beam pulse propagates at c = 1 and preserves energy', () => {
  const flat = minkowskiMetric()
  const sim = new RadM11D({
    metric: flat, xMin: 0, xMax: 2, cells: 200,
    boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}},
    integrator: 'imex-ars2',
  })
  const x0 = 0.5, w = 0.08
  sim.initialize(x => {
    const E = 1e-4 + Math.exp(-(((x - x0) / w) ** 2))
    return {E, fx: 0.999 * E, fy: 0, fz: 0}
  })
  const tEnd = 0.7
  sim.advanceTo(tEnd)
  const xs = sim.x, E = sim.profile('E')
  let peakIdx = 0
  for (let i = 1; i < E.length; i++) if (E[i]! > E[peakIdx]!) peakIdx = i
  // Peak should be at x0 + c * tEnd = 1.2
  expect(Math.abs(xs[peakIdx]! - (x0 + tEnd))).toBeLessThan(0.02)
  for (const r of sim.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
})

test('optically thick static diffusion limit (τ_cell ≫ 1): exact D = 1/(3κ) and 2nd-order convergence', () => {
  const flat = minkowskiMetric()
  const kappaS = 1000, D = 1 / (3 * kappaS)
  const sigma0 = 0.1, base = 0.1, amp = 1.0, tEnd = 1.5 // 4 D t = 0.002 vs σ0² = 0.01 ⇒ clear measurable spreading
  const exactE = (x: number, t: number) => {
    const s2 = sigma0 * sigma0 + 4 * D * t
    return base + amp * (sigma0 / Math.sqrt(s2)) * Math.exp(-(x * x) / s2)
  }
  const errs: number[] = []
  for (const cells of [32, 64, 128]) {
    // At cells = 32, dx = 2/32 = 0.0625 ⇒ τ_cell = κ dx = 62.5 ≫ 1!
    const sim = new RadM11D({
      metric: flat, xMin: -1, xMax: 1, cells,
      background: () => ({vx: 0, vy: 0, vz: 0, kappaA: 0, kappaS, equilibriumEnergy: 0}),
      boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}},
      asymptoticPreserving: true,
      integrator: 'imex-ars2',
    })
    sim.initialize(x => ({E: exactE(x, 0), fx: 0, fy: 0, fz: 0}))
    sim.advanceTo(tEnd)
    const xs = sim.x, E = sim.profile('E')
    let s2 = 0
    for (let c = 0; c < cells; c++) s2 += (E[c]! - exactE(xs[c]!, tEnd)) ** 2
    errs.push(Math.sqrt(s2 / cells))
    for (const r of sim.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
  }
  const order = Math.log2(errs[1]! / errs[2]!)
  expect(errs[2]!).toBeLessThan(1e-3)
  expect(order).toBeGreaterThan(1.7)
})

test('optically thick moving-fluid trapped radiation pulse advects at fluid velocity v = 0.5', () => {
  const flat = minkowskiMetric()
  const v = 0.5, kappaS = 500
  const sim = new RadM11D({
    metric: flat, xMin: 0, xMax: 2, cells: 160,
    background: () => ({vx: v, vy: 0, vz: 0, kappaA: 0, kappaS, equilibriumEnergy: 0}),
    boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}},
    asymptoticPreserving: true,
    integrator: 'imex-ars2',
  })
  const x0 = 0.6, w = 0.1
  sim.initialize(x => {
    const Etilde = 0.1 + Math.exp(-(((x - x0) / w) ** 2))
    return comovingToEulerianRadiation({E: Etilde, fx: 0, fy: 0, fz: 0}, {vx: v, vy: 0, vz: 0}).moments
  })
  const tEnd = 1.0
  sim.advanceTo(tEnd)
  const xs = sim.x, E = sim.profile('E')
  let peakIdx = 0
  for (let i = 1; i < E.length; i++) if (E[i]! > E[peakIdx]!) peakIdx = i
  // Trapped radiation advects at v = 0.5 (x0 + v t = 1.1), NOT c = 1 (1.6) or c/√3 (1.177)
  expect(Math.abs(xs[peakIdx]! - (x0 + v * tEnd))).toBeLessThan(0.025)
  for (const r of sim.diagnostics().budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
})

test('imex-ars2 preserves strict positivity in stiff thermal relaxation from far out of equilibrium', () => {
  const flat = minkowskiMetric()
  for (const [eInit, eEq, kappaA] of [[1000, 1, 200], [1e-3, 10, 200], [1000, 1, 1e6]] as const) {
    const sim = new RadM11D({
      metric: flat, xMin: 0, xMax: 1, cells: 16,
      background: () => ({vx: 0, vy: 0, vz: 0, kappaA, kappaS: 0, equilibriumEnergy: eEq}),
      boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}},
      integrator: 'imex-ars2',
    })
    sim.initialize(() => ({E: eInit, fx: 0, fy: 0, fz: 0}))
    let prevDist = Math.abs(eInit - eEq)
    for (let s = 0; s < 10; s++) {
      sim.step()
      expect(sim.diagnostics().minEnergy).toBeGreaterThan(0)
      const dist = Math.abs(sim.moments(8).E - eEq)
      expect(dist).toBeLessThanOrEqual(prevDist) // monotone relaxation, zero undershoot
      prevDist = dist
    }
    expect(Math.abs(sim.moments(8).E - eEq) / eEq).toBeLessThan(1e-4)
  }
})

// ---------------------------------------------------------------------------
// 6. Coupled 1D GRMHD + M1 Radiation Hydrodynamics Solver
// ---------------------------------------------------------------------------

test('CoupledGrmhdRadM11D conserves total mass, Killing energy and momentum in magnetized and curved flows', () => {
  // (a) Periodic flat magnetized flow with strong radiation-matter exchange
  const flat = minkowskiMetric()
  const thermal = massOpacityModel({kappaAMass: 20, kappaSMass: 30, radiationConstant: 1.0})
  const sim = new CoupledGrmhdRadM11D({
    metric: flat, eos: eos53, thermal, xMin: 0, xMax: 1, cells: 48,
    magneticFlux: 0.2,
    boundary: {
      left: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
      right: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
    },
    integrator: 'imex-ars2',
  })
  sim.initialize(x => {
    const s = Math.sin(2 * Math.PI * x)
    return {
      matter: {rho: 1 + 0.2 * s, p: 0.5 + 0.1 * Math.cos(2 * Math.PI * x), vx: 0.1 * s, vy: 0.05, vz: 0, by: 0.3, bz: -0.2},
      radiation: {E: 1.2 + 0.4 * Math.cos(2 * Math.PI * x), fx: 0.4 * s, fy: -0.1, fz: 0.05},
    }
  })
  sim.advanceTo(0.3)
  const d = sim.diagnostics()
  for (const r of d.combinedBudgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)

  // (b) Curved Rindler spacetime with non-trivial lapse gradient & geometric source
  const rindler = rindlerMetric(1.0)
  const simR = new CoupledGrmhdRadM11D({
    metric: rindler, eos: eos53, thermal, xMin: 1.0, xMax: 2.0, cells: 32,
    integrator: 'imex-ars2',
  })
  simR.initialize(x => ({
    matter: {rho: 1 / x, p: 0.4 / x, vx: 0, vy: 0, vz: 0, by: 0, bz: 0},
    radiation: {E: 0.5 / (x ** 4), fx: 0.05 / (x ** 4), fy: 0, fz: 0},
  }))
  simR.advanceTo(0.15)
  for (const r of simR.diagnostics().combinedBudgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
})

test('coupled optically thick gas + radiation acoustic wave matches exact thermodynamic sound speed', () => {
  // In stiff LTE (κ_a ≫ 1), gas (p_g = ρ T, e_g = p_g/(Γ−1)) + radiation (p_r = a_R T⁴/3, E_r = a_R T⁴)
  // form a single fluid with effective adiabatic index Γ_eff = β + (4−3β)²(Γ−1)/(β + 12(Γ−1)(1−β)) where β = p_g/(p_g+p_r),
  // and relativistic sound speed c_s² = Γ_eff (p_g + p_r) / (ρ + e_g + p_g + 4 p_r).
  const flat = minkowskiMetric()
  const gamma = 5 / 3, eos = idealGasEos(gamma)
  const aR = 3.0 // makes p_r = 1.0 equal to p_g = 1.0 at T = 1 (β = 0.5)
  const rho0 = 2.0, T0 = 1.0, pg0 = rho0 * T0, pr0 = (aR * T0 ** 4) / 3, Er0 = aR * T0 ** 4
  const beta = pg0 / (pg0 + pr0)
  const gammaEff = beta + ((4 - 3 * beta) ** 2 * (gamma - 1)) / (beta + 12 * (gamma - 1) * (1 - beta))
  const wTot = rho0 + pg0 / (gamma - 1) + pg0 + 4 * pr0
  const csExact = Math.sqrt(gammaEff * (pg0 + pr0) / wTot)

  // Perturbation eigenvector along +x: δρ/ρ = ε, δT/T = (Γ_eff − 1) ... wait:
  // Exact adiabatic relation for δT/T at constant entropy: (d ln T / d ln ρ)_s = (4−3β)(Γ−1)/(β + 12(Γ−1)(1−β))
  const dlnT = ((4 - 3 * beta) * (gamma - 1)) / (beta + 12 * (gamma - 1) * (1 - beta))
  const k = 2 * Math.PI, eps = 1e-4

  const thermal = constantOpacityModel({kappaA: 1e4, kappaS: 1e4, radiationConstant: aR, temperatureScale: 1})
  const cells = 96
  const sim = new CoupledGrmhdRadM11D({
    metric: flat, eos, thermal, xMin: 0, xMax: 1, cells,
    boundary: {
      left: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
      right: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
    },
    asymptoticPreserving: true,
    integrator: 'imex-ars2',
  })
  sim.initialize(x => {
    const c = Math.cos(k * x)
    const rho = rho0 * (1 + eps * c)
    const T = T0 * (1 + eps * dlnT * c)
    const p = rho * T
    const vx = csExact * eps * c
    const Etilde = aR * T ** 4
    const rad = comovingToEulerianRadiation({E: Etilde, fx: 0, fy: 0, fz: 0}, {vx, vy: 0, vz: 0}).moments
    return {matter: {rho, p, vx, vy: 0, vz: 0, by: 0, bz: 0}, radiation: rad}
  })
  const tEnd = 0.5 / csExact // half a wavelength travel
  sim.advanceTo(tEnd)

  // Measure phase shift of δρ(x, tEnd) vs exact cos(k(x − csExact * tEnd)) = −cos(kx)
  const xs = sim.x
  let dotCos = 0, dotSin = 0
  for (let c = 0; c < cells; c++) {
    const drho = sim.matterPrimitive(c).rho - rho0
    dotCos += drho * Math.cos(k * xs[c]!)
    dotSin += drho * Math.sin(k * xs[c]!)
  }
  const phase = Math.atan2(dotSin, dotCos) // exact phase is π (or −π)
  const phaseErr = Math.abs(Math.abs(phase) - Math.PI)
  expect(phaseErr).toBeLessThan(0.03)
  for (const r of sim.diagnostics().combinedBudgetResidual) expect(Math.abs(r)).toBeLessThan(1e-11)
})

// ---------------------------------------------------------------------------
// 7. Mirror Symmetry, Validation, Error Handling & Atomic Step Safety
// ---------------------------------------------------------------------------

test('mirror parity symmetry (x → −x, F_x → −F_x, v_x → −v_x) holds to machine precision', () => {
  const flat = minkowskiMetric()
  const thermal = constantOpacityModel({kappaA: 15, kappaS: 25, radiationConstant: 1.0})
  const cells = 40
  const sim = new CoupledGrmhdRadM11D({
    metric: flat, eos: eos53, thermal, xMin: -1, xMax: 1, cells,
    boundary: {
      left: {matter: {kind: 'outflow'}, radiation: {kind: 'outflow'}},
      right: {matter: {kind: 'outflow'}, radiation: {kind: 'outflow'}},
    },
    integrator: 'imex-ars2',
  })
  sim.initialize(x => {
    const g = Math.exp(-8 * x * x)
    return {
      matter: {rho: 1 + 0.5 * g, p: 0.4 + 0.3 * g, vx: 0.15 * x * g, vy: 0.1 * g, vz: 0, by: 0.2 * g, bz: 0},
      radiation: {E: 0.5 + 1.5 * g, fx: 0.4 * x * g, fy: -0.05 * g, fz: 0},
    }
  })
  sim.advanceTo(0.25)
  for (let c = 0; c < cells / 2; c++) {
    const mL = sim.matterPrimitive(c), mR = sim.matterPrimitive(cells - 1 - c)
    const rL = sim.radiationMoments(c), rR = sim.radiationMoments(cells - 1 - c)
    expect(Math.abs(mL.rho - mR.rho)).toBeLessThan(1e-12)
    expect(Math.abs(mL.p - mR.p)).toBeLessThan(1e-12)
    expect(Math.abs(mL.vx + mR.vx)).toBeLessThan(1e-12)
    expect(Math.abs(rL.E - rR.E)).toBeLessThan(1e-12)
    expect(Math.abs(rL.fx + rR.fx)).toBeLessThan(1e-12)
  }
})

test('invalid inputs, non-realizable moments and CFL violation throw structured RadM1Error without corrupting state', () => {
  const flat = createMetricSample()
  expect(errCode(() => m1EddingtonFactor(1.1))).toBe('invalid-input')
  expect(errCode(() => m1PressureTensor({E: -1, fx: 0, fy: 0, fz: 0}))).toBe('non-realizable')
  expect(errCode(() => m1PressureTensor({E: 1, fx: 1.01, fy: 0, fz: 0}))).toBe('non-realizable')
  expect(errCode(() => lorentzBoost4Vector(1, 0, 0, 0, {vx: 1, vy: 0, vz: 0}))).toBe('invalid-state')
  expect(errCode(() => radM1ToFlux({E: 1, fx: 0, fy: 0, fz: 0}, {...flat, alpha: 0}))).toBe('invalid-metric')

  const sim = new RadM11D({metric: minkowskiMetric(), xMin: 0, xMax: 1, cells: 16})
  sim.initialize(() => ({E: 1, fx: 0.2, fy: 0, fz: 0}))
  const before = sim.moments(5).E
  expect(errCode(() => sim.step(10))).toBe('cfl-violation')
  expect(sim.steps).toBe(0)
  expect(sim.moments(5).E).toBe(before)
})
