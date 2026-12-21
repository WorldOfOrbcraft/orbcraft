// Relativistic magnetized jet evolution, Lorentz beaming, Blandford–Znajek energy diagnostics,
// exact steady nozzle reference solutions, SI scaling and covariant synchrotron transfer integration.
import {expect, test} from 'bun:test'
import {SPEED_OF_LIGHT_MS as C} from '../../src/core/physicalConstants'
import {idealGasEos, momentumSource, primitiveToFlux} from '../../src/physics/relativity/grmhd'
import {createMetricSample, sqrtGamma} from '../../src/physics/relativity/grmhdMetric'
import {integrateTransfer} from '../../src/physics/relativity/transfer'
import {synchrotronMedium} from '../../src/physics/relativity/synchrotron'
import {
  beamingFluxBoost,
  beamingFluxExponent,
  blandfordZnajekDiagnostics,
  boostSpecificIntensity,
  brokenCollimationNozzle,
  buildJetSynchrotronInputs,
  buildPowerLawElectronBins,
  BZ_KAPPA_PARABOLOIDAL,
  BZ_KAPPA_SPLIT_MONOPOLE,
  bzSpinCorrection,
  collidingShellsProfile,
  dimensionlessHorizonFlux,
  eddingtonLuminosityW,
  helicalPerpendicularFieldT,
  HORIZON_IMPEDANCE_OHM,
  integrateJetFluxDensity,
  jetBeaming,
  jetComovingPathLengthM,
  jetCounterJetRatio,
  jetSiScaleFromBlackHole,
  kerrSchildJetNozzle,
  madSaturationFluxWb,
  magnetizedJetFromBase,
  maxApparentSpeed,
  michelWindLimit,
  powerLawNozzle,
  relativisticDopplerFactor,
  RelativisticJet1D,
  resolveJetVelocity,
  scaleJetProfileToSi,
  solveBernoulliJet,
  solveMagnetizedJet,
  tangledPerpendicularFieldT,
  VACUUM_PERMEABILITY_HM,
  bernoulliJetFromBase,
} from '../../src/physics/relativity'

const eos43 = idealGasEos(4 / 3)
const eos53 = idealGasEos(5 / 3)
const SOLAR_MASS_KG = 1.98847e30

// ============================================================================
// 1. Lorentz beaming, aberration, superluminal motion and flux boosting
// ============================================================================

test('Lorentz beaming limits: non-relativistic, ultra-relativistic head-on/receding, and critical superluminal angle', () => {
  // Non-relativistic limit β = 0
  const rest = jetBeaming({beta: 0}, 0.7)
  expect(rest.lorentz).toBe(1)
  expect(rest.doppler).toBe(1)
  expect(rest.counterDoppler).toBe(1)
  expect(rest.comovingAngleRad).toBeCloseTo(0.7, 14)
  expect(rest.apparentSpeedC).toBe(0)

  // Ultra-relativistic head-on (Γ = 1000, θ = 0): zero catastrophic cancellation
  const ultra = jetBeaming({lorentz: 1000}, 0)
  const expectedHeadOn = 1000 * (1 + Math.sqrt(1 - 1e-6))
  expect(Math.abs(ultra.doppler / expectedHeadOn - 1)).toBeLessThan(1e-14)
  expect(Math.abs(ultra.counterDoppler * expectedHeadOn - 1)).toBeLessThan(1e-14)
  expect(ultra.comovingAngleRad).toBe(0)
  expect(ultra.apparentSpeedC).toBe(0)

  // Receding θ = π
  const recede = jetBeaming({lorentz: 10}, Math.PI)
  expect(recede.doppler).toBeCloseTo(1 / (10 * (1 + recede.beta)), 14)
  expect(recede.comovingAngleRad).toBeCloseTo(Math.PI, 14)
  expect(recede.apparentSpeedC).toBeLessThan(1e-14)

  // Critical angle θ_* = arcsin(1/Γ) maximizes β_app = Γ β, gives δ = Γ and θ' = π/2
  const crit = maxApparentSpeed({lorentz: 15})
  const atCrit = jetBeaming({lorentz: 15}, crit.angleRad)
  expect(atCrit.doppler).toBeCloseTo(15, 12)
  expect(atCrit.comovingAngleRad).toBeCloseTo(Math.PI / 2, 13)
  expect(atCrit.apparentSpeedC).toBeCloseTo(Math.sqrt(15 * 15 - 1), 12)
  // Strict local maximum
  const left = jetBeaming({lorentz: 15}, crit.angleRad * 0.98)
  const right = jetBeaming({lorentz: 15}, crit.angleRad * 1.02)
  expect(atCrit.apparentSpeedC).toBeGreaterThan(left.apparentSpeedC)
  expect(atCrit.apparentSpeedC).toBeGreaterThan(right.apparentSpeedC)

  // Cosmological redshift scales observedRedshift by 1/(1+z) while leaving local Doppler & R_J invariant
  const z2 = jetBeaming({lorentz: 8}, 0.15, {cosmologicalRedshift: 2})
  expect(z2.observedRedshift).toBeCloseTo(z2.doppler / 3, 14)
  expect(relativisticDopplerFactor({lorentz: 8}, 0.15, 2)).toBeCloseTo(z2.observedRedshift, 14)
})

test('flux boosting exponents, jet-to-counter-jet ratio and helical/tangled comoving perpendicular fields', () => {
  const beta = 0.9
  const theta = 0.35
  const alpha = 0.7
  expect(beamingFluxExponent(alpha, 'continuous')).toBeCloseTo(2.7, 14)
  expect(beamingFluxExponent(alpha, 'blob')).toBeCloseTo(3.7, 14)

  const expectedRatio = ((1 + beta * Math.cos(theta)) / (1 - beta * Math.cos(theta))) ** (2 + alpha)
  expect(jetCounterJetRatio({beta}, theta, alpha, 'continuous') / expectedRatio).toBeCloseTo(1, 13)
  const expectedBlob = ((1 + beta * Math.cos(theta)) / (1 - beta * Math.cos(theta))) ** (3 + alpha)
  expect(jetCounterJetRatio({beta}, theta, alpha, 'blob') / expectedBlob).toBeCloseTo(1, 13)
  const delta = relativisticDopplerFactor({beta}, theta)
  expect(beamingFluxBoost({beta}, theta, alpha, 'continuous')).toBeCloseTo(delta ** (2 + alpha), 12)
  expect(boostSpecificIntensity(2.5, delta)).toBeCloseTo(2.5 * delta ** 3, 12)
  expect(jetComovingPathLengthM(1e12, delta)).toBeCloseTo(1e12 / delta, 12)

  // Helical field limits
  expect(helicalPerpendicularFieldT(3, 0, Math.PI / 6)).toBeCloseTo(3 * Math.sin(Math.PI / 6), 14) // pure poloidal
  expect(helicalPerpendicularFieldT(3, 0, 0)).toBe(0)
  expect(helicalPerpendicularFieldT(0, 4, 0)).toBeCloseTo(4, 14) // pure toroidal head-on
  expect(helicalPerpendicularFieldT(0, 4, Math.PI / 2)).toBeCloseTo(4 / Math.sqrt(2), 14) // pure toroidal side-on
  // Isotropic average of B_⊥² over cos ψ' ∈ [0, 1] equals (2/3) B² for any θ'
  const N = 2000
  let sum2 = 0
  for (let i = 0; i < N; i++) {
    const cosPsi = (i + 0.5) / N
    const sinPsi = Math.sqrt(1 - cosPsi * cosPsi)
    const bp = helicalPerpendicularFieldT(cosPsi, sinPsi, 0.83)
    sum2 += bp * bp
  }
  expect(Math.sqrt(sum2 / N)).toBeCloseTo(tangledPerpendicularFieldT(1), 4)

  // Invalid inputs
  expect(() => resolveJetVelocity({beta: 1})).toThrow(RangeError)
  expect(() => resolveJetVelocity({lorentz: 0.9})).toThrow(RangeError)
  expect(() => jetBeaming({beta: 0.5}, -0.1)).toThrow(RangeError)
  expect(() => jetBeaming({beta: 0.5}, 0.5, {cosmologicalRedshift: -1})).toThrow(RangeError)
})

// ============================================================================
// 2. Blandford–Znajek energy extraction diagnostics
// ============================================================================

test('Blandford–Znajek limits: Schwarzschild zero, slow-spin a² scaling, impedance match & 2nd law of BH thermodynamics', () => {
  const massKg = 1e8 * SOLAR_MASS_KG
  const fluxWb = 1e22

  // Schwarzschild (spin = 0): zero power & torque
  const schw = blandfordZnajekDiagnostics({massKg, spin: 0, horizonFluxWb: fluxWb})
  expect(schw.dimensionlessOmegaH).toBe(0)
  expect(schw.powerW).toBe(0)
  expect(schw.torqueNm).toBe(0)
  expect(schw.horizonDissipationW).toBe(0)

  // Slow-spin quadratic scaling P_BZ ∝ a_*² and exact BZ77 split-monopole formula
  const s1 = blandfordZnajekDiagnostics({massKg, spin: 1e-4, horizonFluxWb: fluxWb, spinModel: 'bz77'})
  const s2 = blandfordZnajekDiagnostics({massKg, spin: 2e-4, horizonFluxWb: fluxWb, spinModel: 'bz77'})
  expect(s2.powerW / s1.powerW).toBeCloseTo(4, 6)
  const exactFormula = (BZ_KAPPA_SPLIT_MONOPOLE / HORIZON_IMPEDANCE_OHM) * s1.blackHole.horizonAngularVelocityRadS ** 2 * fluxWb ** 2
  expect(s1.powerW / exactFormula).toBeCloseTo(1, 13)

  // Impedance matching ν_F = Ω_F / Ω_H and 2nd law of BH thermodynamics (horizon dissipation ≥ 0)
  const opt = blandfordZnajekDiagnostics({massKg, spin: 0.8, horizonFluxWb: fluxWb, omegaRatio: 0.5})
  expect(opt.horizonDissipationW / opt.powerW).toBeCloseTo(1, 13) // at ν_F = 0.5, 50% goes to jet, 50% heats horizon
  expect(opt.horizonSpinDownPowerW / (opt.powerW + opt.horizonDissipationW)).toBeCloseTo(1, 13)
  for (const nu of [0, 0.2, 0.35, 0.5, 0.7, 0.9, 1]) {
    const d = blandfordZnajekDiagnostics({massKg, spin: 0.8, horizonFluxWb: fluxWb, omegaRatio: nu})
    const expectedP = opt.powerW * 4 * nu * (1 - nu)
    expect(Math.abs(d.powerW - expectedP)).toBeLessThan(1e-12 * opt.powerW)
    expect(d.horizonDissipationW).toBeGreaterThanOrEqual(0)
    expect(Math.abs(d.horizonSpinDownPowerW - (d.powerW + d.horizonDissipationW))).toBeLessThan(1e-12 * opt.horizonSpinDownPowerW)
  }
  expect(blandfordZnajekDiagnostics({massKg, spin: 0.8, horizonFluxWb: fluxWb, omegaRatio: 0}).powerW).toBe(0)
  expect(blandfordZnajekDiagnostics({massKg, spin: 0.8, horizonFluxWb: fluxWb, omegaRatio: 1}).powerW).toBe(0)
})

test('Blandford–Znajek high-spin TNM10 MAD efficiency (> 100% at a_* = 0.99) and M87* physical scale check', () => {
  // Tchekhovskoy, Narayan & McKinney (2010, 2011): a_* = 0.99, paraboloidal κ = 0.044, φ_BH = 47 → η_BZ ≈ 1.35 (> 100%)
  const massKg = 6.5e9 * SOLAR_MASS_KG
  const mdot = 1e-4 * SOLAR_MASS_KG / (365.25 * 86400) // 1e-4 M_sun / yr
  const phiMad47 = madSaturationFluxWb(massKg, mdot, 47)
  const mad = blandfordZnajekDiagnostics({
    massKg,
    spin: 0.99,
    horizonFluxWb: phiMad47,
    topology: 'paraboloidal',
    spinModel: 'tnm10',
    massAccretionRateKgS: mdot,
    madFluxLimit: 50,
  })
  expect(mad.accretion).toBeDefined()
  expect(mad.accretion!.dimensionlessFluxGaussian).toBeCloseTo(47, 12)
  // Exact dimensionless identity: η_BZ = (κ / 4π) φ_BH² ω_H² f(ω_H)
  const expectedEta = (BZ_KAPPA_PARABOLOIDAL / (4 * Math.PI)) * 47 * 47 * mad.dimensionlessOmegaH ** 2 * mad.spinCorrectionFactor
  expect(mad.accretion!.efficiency).toBeCloseTo(expectedEta, 12)
  expect(mad.accretion!.efficiency).toBeGreaterThan(1.3)
  expect(mad.accretion!.efficiency).toBeLessThan(1.5)
  expect(mad.accretion!.madFluxFraction).toBeCloseTo(47 / 50, 12)

  // Extremal Kerr a_* = 1: ω_H = 0.5, f_TNM10(0.5) = 0.77
  expect(bzSpinCorrection(0.5, 'tnm10')).toBeCloseTo(0.77, 14)
  const ext = blandfordZnajekDiagnostics({massKg, spin: 1, horizonFieldT: 1e-3})
  expect(ext.dimensionlessOmegaH).toBeCloseTo(0.5, 14)
  expect(ext.equivalentHorizonFieldT).toBeCloseTo(1e-3, 14)

  // M87*-like scale check: 6.5e9 M_sun, a_* = 0.9, B_H = 1 mT (10 G) → P_BZ ≈ 3.9e34 W (~3.9e41 erg/s;
  // scales as B_H², reaching ~4e36 W ≈ 4e43 erg/s at B_H = 10 mT = 100 G)
  const m87 = blandfordZnajekDiagnostics({massKg, spin: 0.9, horizonFieldT: 1e-3})
  expect(m87.powerW).toBeGreaterThan(3.5e34)
  expect(m87.powerW).toBeLessThan(4.5e34)
  const m87Strong = blandfordZnajekDiagnostics({massKg, spin: 0.9, horizonFieldT: 1e-2})
  expect(m87Strong.powerW / m87.powerW).toBeCloseTo(100, 12)
  expect(m87.eddingtonLuminosityW).toBeCloseTo(eddingtonLuminosityW(massKg), 12)
  expect(m87.eddingtonLuminosityW / 6.5e9).toBeGreaterThan(1.25e31) // ~1.26e31 W / M_sun
  expect(m87.eddingtonLuminosityW / 6.5e9).toBeLessThan(1.27e31)

  // Invalid inputs
  expect(() => blandfordZnajekDiagnostics({massKg, spin: 1.05, horizonFluxWb: 1})).toThrow(RangeError)
  expect(() => blandfordZnajekDiagnostics({massKg, spin: 0.5, horizonFluxWb: -1})).toThrow(RangeError)
  expect(() => blandfordZnajekDiagnostics({massKg, spin: 0.5, horizonFluxWb: 1, omegaRatio: 1.1})).toThrow(RangeError)
  expect(() => dimensionlessHorizonFlux(-1, massKg, mdot)).toThrow(RangeError)
})

// ============================================================================
// 3. Exact steady relativistic jet nozzle references & pointwise GRMHD residuals
// ============================================================================

test('exact relativistic Bernoulli nozzle: fireball Γ ∝ R scaling, asymptotic saturation & pointwise flux-source residual', () => {
  // Ultrarelativistic thermal fireball test (Γ = 4/3, h_0 ≫ 1, u_0 ≫ 1): W(z) ∝ R(z) while hot, saturating at μ = h_0 W_0
  const base = bernoulliJetFromBase({rho: 1, p: 500, vx: 0.99, areaFactor: 1, eos: eos43})
  const s1 = solveBernoulliJet({...base, areaFactor: 1})
  const s4 = solveBernoulliJet({...base, areaFactor: 16}) // R = 4 R_0
  const sFar = solveBernoulliJet({...base, areaFactor: 1e20}) // R = 1e10 R_0 (cold limit)
  expect(s1.lorentz * s1.specificEnthalpy).toBeCloseTo(base.bernoulli, 10)
  expect(s4.lorentz * s4.specificEnthalpy).toBeCloseTo(base.bernoulli, 10)
  // Fireball linear scaling: W(4 R_0) / W(R_0) ≈ 4 while h ≫ 1 and u ≫ 1
  expect(s4.lorentz / s1.lorentz).toBeCloseTo(4, 1)
  // Complete thermal-to-kinetic conversion as R → ∞: W → μ
  expect(sFar.lorentz / base.bernoulli).toBeCloseTo(1, 3)

  // Subsonic vs supersonic branches share the same Bernoulli constant and straddle the exact sonic point v = c_s
  const sub = solveBernoulliJet({...base, areaFactor: 4, branch: 'subsonic'})
  const sup = solveBernoulliJet({...base, areaFactor: 4, branch: 'supersonic'})
  expect(sub.fourVelocity).toBeLessThan(sub.sonicFourVelocity)
  expect(sup.fourVelocity).toBeGreaterThan(sup.sonicFourVelocity)
  expect(sub.primitive.vx).toBeLessThan(sub.soundSpeed)
  expect(sup.primitive.vx).toBeGreaterThan(sup.soundSpeed)
  expect(sub.lorentz * sub.specificEnthalpy).toBeCloseTo(base.bernoulli, 10)
  // Choked flow (μ below sonic minimum) is rejected
  expect(() => solveBernoulliJet({...base, bernoulli: sup.minBernoulli * 0.99, areaFactor: 4})).toThrow()

  // Static uniform gas + pure poloidal monopole/flux-tube field has exact zero axial force residual ∂_z(√γ f) − √γ s = 0
  // on an arbitrary differentially expanding nozzle (q ≠ q_w)
  const diff = powerLawNozzle({radius0: 1.2, z0: 1, exponent: 0.4, widthExponent: 0.9})
  const phiStatic = 2.5
  for (const z of [1.5, 3.2]) {
    const h0 = 1e-4
    const fluxSx = (zz: number) => {
      const g = diff.metric.sample(zz, createMetricSample()), sg = sqrtGamma(g)
      return sg * primitiveToFlux({rho: 1, p: 0.8, vx: 0, vy: 0, vz: 0, bx: phiStatic / sg, by: 0, bz: 0}, g, eos43).sx
    }
    const g = diff.metric.sample(z, createMetricSample()), sg = sqrtGamma(g)
    const src = sg * momentumSource({rho: 1, p: 0.8, vx: 0, vy: 0, vz: 0, bx: phiStatic / sg, by: 0, bz: 0}, g, eos43)
    expect(Math.abs((fluxSx(z + h0) - fluxSx(z - h0)) / (2 * h0) - src)).toBeLessThan(1e-7)
  }

  // Pointwise steady GRMHD residual ∂_z(√γ f) − √γ s = 0 on a paraboloidal nozzle
  const nozzle = powerLawNozzle({radius0: 1, z0: 1, exponent: 0.5})
  const flow = bernoulliJetFromBase({rho: 1, p: 1.5, vx: 0.8, areaFactor: nozzle.areaFactor(1), eos: eos43})
  const F = (z: number) => {
    const g = nozzle.metric.sample(z, createMetricSample())
    const sg = sqrtGamma(g)
    const sol = solveBernoulliJet({...flow, areaFactor: nozzle.areaFactor(z)})
    const f = primitiveToFlux(sol.primitive, g, eos43)
    return [f.D * sg, f.sx * sg, f.e * sg]
  }
  const h = 1e-4
  for (const z of [1.5, 3, 6]) {
    const g = nozzle.metric.sample(z, createMetricSample())
    const sg = sqrtGamma(g)
    const sol = solveBernoulliJet({...flow, areaFactor: nozzle.areaFactor(z)})
    const fp = F(z + h), fm = F(z - h)
    const src = sg * momentumSource(sol.primitive, g, eos43)
    expect(Math.abs((fp[0]! - fm[0]!) / (2 * h))).toBeLessThan(1e-8)
    expect(Math.abs((fp[1]! - fm[1]!) / (2 * h) - src)).toBeLessThan(1e-7)
    expect(Math.abs((fp[2]! - fm[2]!) / (2 * h))).toBeLessThan(1e-8)
  }
})

test('exact relativistic magnetized jet: Michel cold-wind limit, differential-collimation Poynting acceleration & pointwise GRMHD residual', () => {
  // 1. Cold conical Michel (1969) limit: Γ_∞ = √(1 + σ_M^{2/3}), μ = (1 + σ_M^{2/3})^{3/2}, σ_∞ = σ_M^{2/3}
  const sigmaM = 27 // σ_M^{1/3} = 3, σ_M^{2/3} = 9, W_∞ = √10, μ = 10√10
  const michel = michelWindLimit(sigmaM)
  expect(michel.terminalFourVelocity).toBeCloseTo(3, 14)
  expect(michel.terminalLorentz).toBeCloseTo(Math.sqrt(10), 14)
  expect(michel.bernoulli).toBeCloseTo(10 * Math.sqrt(10), 14)
  expect(michel.asymptoticFluxMagnetization).toBeCloseTo(9, 14)

  // Match solveMagnetizedJet at large R ≫ R_LC with tiny K → 0 to the exact Michel critical solution
  const phi = 3, jm = 1, omegaF = Math.sqrt(sigmaM * jm) / phi // σ_M = Φ² Ω_F² / J_M = 27
  const coldSol = solveMagnetizedJet({
    eos: eos43,
    entropyK: 1e-12,
    magneticFlux: phi,
    massFlux: jm,
    omegaF,
    angularMomentum: 0,
    bernoulli: michel.bernoulli * (1 + 1e-6), // slightly supercritical so two distinct roots bracket u_∞
  }, 1e4, 1e4, 'super-fast')
  expect(coldSol.lorentz / michel.terminalLorentz).toBeCloseTo(1, 2)
  expect(coldSol.bernoulliMatter + coldSol.bernoulliEm).toBeCloseTo(michel.bernoulli * (1 + 1e-6), 10)

  // 2. Differential flux-surface collimation (q_w > q): genuine Poynting-to-kinetic acceleration beyond Michel limit
  const diffNozzle = powerLawNozzle({radius0: 1.5, z0: 1, exponent: 0.5, widthExponent: 0.9})
  const baseInv = magnetizedJetFromBase({
    rho: 0.25, p: 0.08, vx: 0.82, vPhi: 0.12,
    bPoloidal: 1.2, bPhi: -2.2,
    radius: diffNozzle.radius(1), width: diffNozzle.width(1), eos: eos43,
  })
  const solIn = solveMagnetizedJet(baseInv, diffNozzle.radius(1), diffNozzle.width(1), 'super-fast')
  const solOut = solveMagnetizedJet(baseInv, diffNozzle.radius(12), diffNozzle.width(12), 'super-fast')
  // Poynting flux drops and bulk Lorentz factor rises while total Bernoulli μ is conserved to machine precision
  expect(solOut.lorentz).toBeGreaterThan(solIn.lorentz * 1.8)
  expect(solOut.bernoulliEm).toBeLessThan(solIn.bernoulliEm * 0.6)
  expect(solOut.bernoulliMatter).toBeGreaterThan(solIn.bernoulliMatter * 1.5)
  expect(solIn.bernoulliMatter + solIn.bernoulliEm).toBeCloseTo(baseInv.bernoulli, 12)
  expect(solOut.bernoulliMatter + solOut.bernoulliEm).toBeCloseTo(baseInv.bernoulli, 12)

  // 3. Pointwise GRMHD flux-source residual ∂_z(√γ f) − √γ s = 0 for ALL 7 conserved variables on diffNozzle
  const F = (z: number) => {
    const g = diffNozzle.metric.sample(z, createMetricSample())
    const sg = sqrtGamma(g)
    const sol = solveMagnetizedJet(baseInv, diffNozzle.radius(z), diffNozzle.width(z), 'super-fast')
    const f = primitiveToFlux(sol.primitive, g, eos43)
    return [f.D, f.sx, f.sy, f.sz, f.e, f.by, f.bz].map(v => v * sg)
  }
  const h = 1e-4
  for (const z of [1.8, 4.5, 9.0]) {
    const g = diffNozzle.metric.sample(z, createMetricSample())
    const sg = sqrtGamma(g)
    const sol = solveMagnetizedJet(baseInv, diffNozzle.radius(z), diffNozzle.width(z), 'super-fast')
    const fp = F(z + h), fm = F(z - h)
    const src = sg * momentumSource(sol.primitive, g, eos43)
    for (let k = 0; k < 7; k++) {
      const div = (fp[k]! - fm[k]!) / (2 * h) - (k === 1 ? src : 0)
      expect(Math.abs(div)).toBeLessThan(1e-7)
    }
  }
})

// ============================================================================
// 4. Time-dependent RelativisticJet1D evolution: convergence, conservation & shocks
// ============================================================================

test('RelativisticJet1D converges at ~2nd order to the exact steady magnetized accelerating jet with exact conservation', () => {
  const nozzle = powerLawNozzle({radius0: 1.5, z0: 1, exponent: 0.5, widthExponent: 0.85})
  // Define invariants at z = 1 (upstream of zMin = 1.5 so left ghost cells remain cleanly super-fast)
  const baseInv = magnetizedJetFromBase({
    rho: 0.3, p: 0.1, vx: 0.82, vPhi: 0.1,
    bPoloidal: 1.0, bPhi: -1.8,
    radius: nozzle.radius(1), width: nozzle.width(1), eos: eos43,
  })
  const exactAt = (z: number) => {
    const {bx: _bx, ...rest} = solveMagnetizedJet(baseInv, nozzle.radius(z), nozzle.width(z), 'super-fast').primitive
    return rest
  }

  const l2Errors: number[] = []
  for (const cells of [32, 64, 128]) {
    const jet = new RelativisticJet1D({
      nozzle,
      eos: eos43,
      zMin: 1.5,
      zMax: 6.5,
      cells,
      magneticFlux: baseInv.magneticFlux,
      boundary: {left: {kind: 'fixed', state: exactAt}, right: {kind: 'outflow'}},
    })
    jet.initializeMagnetizedSteady(baseInv, 'super-fast')
    jet.advanceTo(1.2)

    const diag = jet.diagnostics()
    expect(diag.grmhd.divergenceB).toBeLessThan(1e-13)
    for (const r of diag.grmhd.budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
    expect(diag.energyDecompositionResidual).toBeLessThan(1e-12)
    expect(diag.accelerationRatio).toBeGreaterThan(1.3)
    expect(diag.poyntingConversionFraction).toBeGreaterThan(0.1)

    // Compare interior cells (excluding last 2 outflow boundary cells where zero-gradient BC is 1st-order)
    let err2 = 0, ref2 = 0
    for (let c = 0; c < cells - 3; c++) {
      const cell = jet.cellDiagnostics(c)
      const ref = solveMagnetizedJet(baseInv, nozzle.radius(cell.z), nozzle.width(cell.z), 'super-fast')
      err2 += (cell.lorentz - ref.lorentz) ** 2
      ref2 += ref.lorentz ** 2
    }
    l2Errors.push(Math.sqrt(err2 / ref2))
  }
  const order1 = Math.log2(l2Errors[0]! / l2Errors[1]!)
  const order2 = Math.log2(l2Errors[1]! / l2Errors[2]!)
  expect(order1).toBeGreaterThan(1.6)
  expect(order2).toBeGreaterThan(1.6)
  expect(l2Errors[2]!).toBeLessThan(2e-4)
})

test('RelativisticJet1D evolves a hydrodynamic Bernoulli jet, broken collimation nozzle, and curved Kerr–Schild radial jet with exact conservation', () => {
  // 1. Paraboloidal hydrodynamic Bernoulli jet
  const para = powerLawNozzle({radius0: 1, z0: 1, exponent: 0.5})
  const bFlow = bernoulliJetFromBase({rho: 1, p: 1.5, vx: 0.8, areaFactor: para.areaFactor(1), eos: eos43})
  const exactHydro = (z: number) => {
    const {bx: _bx, ...rest} = solveBernoulliJet({...bFlow, areaFactor: para.areaFactor(z)}).primitive
    return rest
  }
  const hydroJet = new RelativisticJet1D({
    nozzle: para,
    eos: eos43,
    zMin: 1,
    zMax: 6,
    cells: 96,
    boundary: {left: {kind: 'fixed', state: exactHydro}, right: {kind: 'outflow'}},
  })
  hydroJet.initializeBernoulli(bFlow)
  hydroJet.advanceTo(1.5)
  const hDiag = hydroJet.diagnostics()
  expect(hDiag.accelerationRatio).toBeGreaterThan(1.7)
  for (const r of hDiag.grmhd.budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
  expect(hDiag.energyDecompositionResidual).toBeLessThan(1e-12)
  expect(Math.abs(hDiag.integratedEnergyEm)).toBeLessThan(1e-14)

  // 2. Broken paraboloidal-to-conical nozzle (Asada & Nakamura 2012) with magnetized wind launching
  const broken = brokenCollimationNozzle({radius0: 1, z0: 1, zBreak: 4, innerExponent: 0.5, outerExponent: 1, sharpness: 2})
  const brokenJet = new RelativisticJet1D({
    nozzle: broken,
    eos: eos43,
    zMin: 1,
    zMax: 8,
    cells: 80,
    magneticFlux: 1.5,
    boundary: {
      left: {kind: 'fixed', state: z => ({rho: 0.5 / broken.areaFactor(z), p: 0.2 / broken.areaFactor(z), vx: 0.75, vy: 0.1 / broken.radius(z), vz: 0, by: -1.2 / broken.radius(z), bz: 0})},
      right: {kind: 'outflow'},
    },
  })
  brokenJet.initialize(z => ({rho: 0.5 / broken.areaFactor(z), p: 0.2 / broken.areaFactor(z), vx: 0.75, vy: 0.1 / broken.radius(z), vz: 0, by: -1.2 / broken.radius(z), bz: 0}))
  brokenJet.advanceTo(1.0)
  const bDiag = brokenJet.diagnostics()
  for (const r of bDiag.grmhd.budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
  expect(bDiag.grmhd.divergenceB).toBeLessThan(1e-13)
  expect(bDiag.energyDecompositionResidual).toBeLessThan(1e-12)

  // 3. Curved-spacetime radial magnetized jet on ingoing Kerr–Schild Schwarzschild metric
  const ks = kerrSchildJetNozzle(1, Math.PI / 6)
  const ksJet = new RelativisticJet1D({
    nozzle: ks,
    eos: eos43,
    zMin: 3,
    zMax: 12,
    cells: 80,
    magneticFlux: 2.0,
    boundary: {
      left: {kind: 'fixed', state: r => ({rho: 2 / (r * r), p: 0.8 / (r * r), vx: 0.55, vy: 0.08 / r, vz: 0, by: -0.9 / r, bz: 0})},
      right: {kind: 'outflow'},
    },
  })
  ksJet.initialize(r => ({rho: 2 / (r * r), p: 0.8 / (r * r), vx: 0.55, vy: 0.08 / r, vz: 0, by: -0.9 / r, bz: 0}))
  ksJet.advanceTo(1.5)
  const ksDiag = ksJet.diagnostics()
  for (const r of ksDiag.grmhd.budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
  expect(ksDiag.grmhd.divergenceB).toBeLessThan(1e-13)
  expect(ksDiag.energyDecompositionResidual).toBeLessThan(1e-12)
  expect(ksDiag.integratedEnergyEm).toBeGreaterThan(0)
})

test('relativistic magnetized internal shock (colliding shells): shock heating, positivity and exact conservation', () => {
  const cyl = powerLawNozzle({radius0: 1, z0: 1, exponent: 0})
  const jet = new RelativisticJet1D({
    nozzle: cyl,
    eos: eos53,
    zMin: 1,
    zMax: 5,
    cells: 160,
    magneticFlux: 0.5,
    boundary: {left: {kind: 'outflow'}, right: {kind: 'outflow'}},
  })
  const pInit = 0.05
  jet.initialize(collidingShellsProfile({
    zShock: 2.5,
    fastShell: {rho: 1, p: pInit, vx: 0.85, vy: 0, vz: 0, by: -0.6, bz: 0},
    slowShell: {rho: 1, p: pInit, vx: 0.25, vy: 0, vz: 0, by: -0.6, bz: 0},
  }))
  jet.advanceTo(0.8)
  const diag = jet.diagnostics()
  for (const r of diag.grmhd.budgetResidual) expect(Math.abs(r)).toBeLessThan(1e-12)
  expect(diag.grmhd.divergenceB).toBe(0)
  expect(diag.grmhd.minDensity).toBeGreaterThan(0)
  expect(diag.grmhd.minPressure).toBeGreaterThan(0)
  // Forward and reverse shocks compress & heat plasma well above initial pressure
  const profile = jet.profile()
  const maxP = Math.max(...profile.map(c => c.primitive.p))
  expect(maxP).toBeGreaterThan(5 * pInit)
})

// ============================================================================
// 5. SI scaling & end-to-end covariant synchrotron transfer integration
// ============================================================================

test('SI scaling identities and exact power-law electron bin conservation (including p_e = 1, 2, 2.5)', () => {
  const scale = jetSiScaleFromBlackHole({massKg: 1e9 * SOLAR_MASS_KG, magneticFieldT: 1e-2})
  // Exact identity: B_0² / (2 μ_0) = ρ_0 c² / 2
  expect(scale.magneticFieldT ** 2 / VACUUM_PERMEABILITY_HM).toBeCloseTo(scale.pressurePa, 12)
  expect(scale.powerW).toBeCloseTo(scale.massFluxKgS * C * C, 12)

  // Power-law bin conservation for p_e = 1, 2, 2.5 (no singularity at p_e = 1 or 2)
  const uTarget = 1.23e-4 // J/m^3
  for (const pIndex of [1, 2, 2.5, 3.2]) {
    const res = buildPowerLawElectronBins(uTarget, null, 1e-3, 10, 1e4, pIndex, 32)
    let nSum = 0, uSum = 0
    for (const b of res.bins) {
      nSum += b.densityM3
      uSum += b.densityM3 * b.gamma * 9.1093837139e-31 * C * C
    }
    expect(Math.abs(nSum / res.densityM3 - 1)).toBeLessThan(1e-13)
    expect(Math.abs(uSum / uTarget - 1)).toBeLessThan(1e-13)
  }
})

test('end-to-end synchrotron transfer: continuous-jet δ^{2+α} beaming, optically thin flux identity, SSA ν^{5/2} & axial blazar ray', () => {
  // Uniform cylindrical relativistic magnetized jet so exact analytic thin & thick synchrotron limits apply
  const cyl = powerLawNozzle({radius0: 2, z0: 1, exponent: 0})
  const jet = new RelativisticJet1D({
    nozzle: cyl,
    eos: eos43,
    zMin: 1,
    zMax: 11,
    cells: 10,
    magneticFlux: 0.4,
  })
  const beta = 0.85
  jet.initialize(() => ({rho: 1, p: 0.5, vx: beta, vy: 0, vz: 0, by: -0.6, bz: 0}))
  const profile = jet.profile()
  const scale = jetSiScaleFromBlackHole({massKg: 1e8 * SOLAR_MASS_KG, magneticFieldT: 1e-4})
  const siProfile = scaleJetProfileToSi(profile, eos43, scale)

  // Verify SI dimensionless invariants match code invariants
  expect(siProfile[0]!.sigma).toBeCloseTo(profile[0]!.sigma, 14)
  expect(siProfile[0]!.magneticEnergyDensityJm3 / (siProfile[0]!.densityKgM3 * C * C * profile[0]!.specificEnthalpy))
    .toBeCloseTo(0.5 * profile[0]!.sigma, 12)

  // 1. Optically thin approaching vs receding jet flux ratio matches exact δ^{2+α} continuous-jet law
  const pIndex = 2.6 // optically thin synchrotron spectral index α = (p - 1)/2 = 0.8
  const alphaSync = (pIndex - 1) / 2
  const theta = 0.4
  const dA = 1e24 // ~32 Mpc
  const electrons = {
    gammaMin: 20,
    gammaMax: 5e4,
    powerLawIndex: pIndex,
    bins: 48,
    normalization: {mode: 'magnetic-fraction' as const, epsilonB: 0.01},
  }

  const approachIn = buildJetSynchrotronInputs(profile, eos43, scale, {viewingAngleRad: theta}, electrons)
  const recedeIn = buildJetSynchrotronInputs(profile, eos43, scale, {viewingAngleRad: Math.PI - theta}, electrons)
  // Pick optically thin frequencies well inside the power-law range ν_c(γ_min) ≪ ν ≪ ν_c(γ_max)
  const nuThin = Float64Array.of(1e11, 3e11)
  const iApp = new Float64Array(profile.length * nuThin.length)
  const iRec = new Float64Array(profile.length * nuThin.length)
  const tauApp = new Float64Array(profile.length * nuThin.length)
  integrateTransfer({medium: synchrotronMedium(approachIn.segments), rays: approachIn.rays, nuObsHz: nuThin, out: iApp, opticalDepth: tauApp})
  integrateTransfer({medium: synchrotronMedium(recedeIn.segments), rays: recedeIn.rays, nuObsHz: nuThin, out: iRec})
  expect(tauApp[0]!).toBeLessThan(1e-3) // confirm optically thin

  const radiiM = siProfile.map(c => c.radiusM)
  const dzM = jet.dz * scale.lengthM
  const fApp = integrateJetFluxDensity({intensities: iApp, frequencyCount: nuThin.length, radiiM, dzM, viewingAngleRad: theta, angularDiameterDistanceM: dA})
  const fRec = integrateJetFluxDensity({intensities: iRec, frequencyCount: nuThin.length, radiiM, dzM, viewingAngleRad: Math.PI - theta, angularDiameterDistanceM: dA})

  // Measure actual spectral index α_num of the discrete binned synchrotron power law and verify R_J = (δ_+/δ_-)^{2+α}
  const alphaNum = -Math.log(fApp[1]! / fApp[0]!) / Math.log(nuThin[1]! / nuThin[0]!)
  expect(Math.abs(alphaNum - alphaSync)).toBeLessThan(0.03)
  const expectedRj = jetCounterJetRatio({beta}, theta, alphaNum, 'continuous')
  expect(fApp[0]! / fRec[0]!).toBeCloseTo(expectedRj, 1) // within ~1% across discrete electron binning

  // Exact optically thin volume identity: F_ν = (δ² / d_A²) j'_ν'(ν_obs / δ) V_lab
  const coef = new Float64Array(2)
  const med = synchrotronMedium(approachIn.segments)
  const delta = approachIn.diagnostics[0]!.doppler
  med.coefficients(0, nuThin[0]! / delta, coef)
  const vLab = profile.length * Math.PI * radiiM[0]! * radiiM[0]! * dzM
  const exactThinFnu = (delta * delta / (dA * dA)) * coef[0]! * vLab
  expect(Math.abs(fApp[0]! / exactThinFnu - 1)).toBeLessThan(1e-3)

  // 2. Optically thick (self-absorbed) synchrotron regimes:
  //    (a) Below ν_c(γ_min): Rayleigh–Jeans low-energy cutoff I_ν ∝ ν²
  //    (b) Above ν_c(γ_min) while τ ≫ 1: classic power-law SSA I_ν ∝ ν^{5/2}
  const denseScale = jetSiScaleFromBlackHole({massKg: 1e8 * SOLAR_MASS_KG, magneticFieldT: 1e-2})
  const thickRjIn = buildJetSynchrotronInputs(profile, eos43, denseScale, {viewingAngleRad: theta}, {
    ...electrons,
    gammaMin: 20,
    normalization: {mode: 'magnetic-fraction', epsilonB: 1},
  })
  const nuRj = Float64Array.of(1e9, 2e9) // ≪ ν_c(γ_min = 20)
  const iRj = new Float64Array(profile.length * nuRj.length)
  const tauRj = new Float64Array(profile.length * nuRj.length)
  integrateTransfer({medium: synchrotronMedium(thickRjIn.segments), rays: thickRjIn.rays, nuObsHz: nuRj, out: iRj, opticalDepth: tauRj})
  expect(tauRj[0]!).toBeGreaterThan(20)
  const rjSlope = Math.log(iRj[1]! / iRj[0]!) / Math.log(nuRj[1]! / nuRj[0]!)
  expect(rjSlope).toBeCloseTo(2.0, 1)

  // Above ν_c(γ_min) with lower γ_min = 3 and B_0 = 1e-3 T (ν_c(γ_min) ~ 2e8 Hz), ν = 3e9, 6e9 Hz still deeply thick
  const ssaScale = jetSiScaleFromBlackHole({massKg: 1e9 * SOLAR_MASS_KG, magneticFieldT: 1e-3})
  const thickSsaIn = buildJetSynchrotronInputs(profile, eos43, ssaScale, {viewingAngleRad: theta}, {
    ...electrons,
    gammaMin: 3,
    gammaMax: 1e4,
    bins: 64,
    normalization: {mode: 'magnetic-fraction', epsilonB: 1},
  })
  const nuSsa = Float64Array.of(5e9, 1e10)
  const iSsa = new Float64Array(profile.length * nuSsa.length)
  const tauSsa = new Float64Array(profile.length * nuSsa.length)
  integrateTransfer({medium: synchrotronMedium(thickSsaIn.segments), rays: thickSsaIn.rays, nuObsHz: nuSsa, out: iSsa, opticalDepth: tauSsa})
  expect(tauSsa[0]!).toBeGreaterThan(20)
  const ssaSlope = Math.log(iSsa[1]! / iSsa[0]!) / Math.log(nuSsa[1]! / nuSsa[0]!)
  expect(ssaSlope).toBeCloseTo(2.5, 1)

  // Self-absorbed beaming: for I'_ν' ∝ ν'^{5/2}, I_obs(ν) = δ³ (ν/δ)^{5/2} ∝ δ^{1/2}
  const thickSsaRec = buildJetSynchrotronInputs(profile, eos43, ssaScale, {viewingAngleRad: Math.PI - theta}, {
    ...electrons,
    gammaMin: 3,
    gammaMax: 1e4,
    bins: 64,
    normalization: {mode: 'magnetic-fraction', epsilonB: 1},
  })
  const iSsaRec = new Float64Array(profile.length * nuSsa.length)
  integrateTransfer({medium: synchrotronMedium(thickSsaRec.segments), rays: thickSsaRec.rays, nuObsHz: nuSsa, out: iSsaRec})
  const expectedSsaBeam = Math.sqrt(thickSsaIn.diagnostics[0]!.doppler / thickSsaRec.diagnostics[0]!.doppler)
  expect(Math.abs((iSsa[0]! / iSsaRec[0]!) / expectedSsaBeam - 1)).toBeLessThan(0.03)

  // Cosmological redshift z = 1: exact F_ν = [(1 + z) δ² / d_L²] j'_ν'(ν_obs (1 + z) / δ) V_lab with d_A = d_L / (1 + z)²
  const zCosm = 1.0
  const dL = dA * (1 + zCosm) ** 2
  const cosmoIn = buildJetSynchrotronInputs(profile, eos43, scale, {viewingAngleRad: theta, cosmologicalRedshift: zCosm}, {
    ...electrons,
    normalization: {mode: 'energy-fraction', epsilonE: 0.1},
  })
  const iCosmo = new Float64Array(profile.length * nuThin.length)
  integrateTransfer({medium: synchrotronMedium(cosmoIn.segments), rays: cosmoIn.rays, nuObsHz: nuThin, out: iCosmo})
  const fCosmo = integrateJetFluxDensity({intensities: iCosmo, frequencyCount: nuThin.length, radiiM, dzM, viewingAngleRad: theta, angularDiameterDistanceM: dA})
  const cosmoMed = synchrotronMedium(cosmoIn.segments)
  const cosmoDelta = cosmoIn.diagnostics[0]!.doppler
  cosmoMed.coefficients(0, nuThin[0]! * (1 + zCosm) / cosmoDelta, coef)
  const exactCosmoFnu = ((1 + zCosm) * cosmoDelta * cosmoDelta / (dL * dL)) * coef[0]! * vLab
  expect(Math.abs(fCosmo[0]! / exactCosmoFnu - 1)).toBeLessThan(1e-3)

  // Number-fraction electron normalization and alternative SI scale constructors
  const scaleFromMdot = jetSiScaleFromBlackHole({massKg: 1e8 * SOLAR_MASS_KG, massFluxKgS: 1e20})
  expect(scaleFromMdot.massFluxKgS).toBeCloseTo(1e20, -6)
  const numIn = buildJetSynchrotronInputs(profile, eos43, scaleFromMdot, {viewingAngleRad: theta}, {
    ...electrons,
    normalization: {mode: 'number-fraction', fraction: 0.05},
  })
  expect(numIn.diagnostics[0]!.electronDensityM3).toBeGreaterThan(0)

  // 3. Head-on axial blazar ray (θ = 0) through an accelerating magnetized jet
  const axialIn = buildJetSynchrotronInputs(profile, eos43, scale, {viewingAngleRad: 0, geometry: 'axial'}, {
    ...electrons,
    fieldGeometry: 'helical',
  })
  const iAxial = new Float64Array(nuThin.length)
  integrateTransfer({medium: synchrotronMedium(axialIn.segments), rays: axialIn.rays, nuObsHz: nuThin, out: iAxial})
  expect(axialIn.rays.rayOffsets.length).toBe(2)
  expect(iAxial[0]!).toBeGreaterThan(0)
  expect(Number.isFinite(iAxial[0]!)).toBe(true)
  expect(axialIn.diagnostics[0]!.coolingTimeGammaMaxS).toBeGreaterThan(0)
  expect(axialIn.diagnostics[0]!.dynamicalTimeS).toBeGreaterThan(0)
})
