import {expect, test} from 'bun:test'
import * as physics from '../../src/physics'
import {BLAST_DAMAGE, blastOverpressurePa, blastWindMs, bolideLuminousEfficiency, fireballRadiusM, freeAirOverpressurePa, overpressureRangeM,
  thermalExposureJm2, thermalRangeM, thermalThresholdJm2} from '../../src/physics/blast'
import {CRATER_TARGETS, craterScaling} from '../../src/physics/crater'
import {ballisticFlight, ejectaDistribution, ejectaThicknessM, mcGetchinThicknessM, plumeSettingsFromCrater} from '../../src/physics/ejecta'
import {atmosphericEntry, entryTrajectory, impactorStrengthPa, KILOTON_TNT_J} from '../../src/physics/entry'
import {shockPlume} from '../../src/physics/shockPlume'
import {magmaOceanCooling, meltSheetCooling} from '../../src/physics/thermalEvolution'
import {elasticLoveNumbers} from '../../src/physics/tide'
import {maxwellLoveNumber, TIDAL_RESPONSE, tidalHeating, tidalHeatingAt} from '../../src/physics/tidalHeating'
import {impactEffects} from '../../src/simulation/impactEffects'

// 0.49 physics line (docs/release-notes/0.49-physics.md): atmospheric entry and airburst, crater scaling, ejecta,
// long-term cooling of impact melt and tidal heating. Reference values are those of the cited papers.

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
const YEAR = 3.15576e7
const SIGMA = 5.670374419e-8

// ---- 1. Atmospheric entry and airburst --------------------------------------------------------------------------------

test('the closed-form entry reproduces the Earth Impact Effects Program cases', () => {
  // Collins et al. 2005 eq. 9: 130 Pa at zero density; a stony body of 3000 kg/m³ about 0.3 MPa.
  expect(impactorStrengthPa(1e-9)).toBeCloseTo(10 ** 2.107, 2)
  expect(impactorStrengthPa(3000)).toBeGreaterThan(2e5)
  expect(impactorStrengthPa(3000)).toBeLessThan(5e5)
  // Table 6: the Barringer-scale iron (40 m, 8000 kg/m³, 20 km/s, 45°) loses 50 % of its speed and makes a crater.
  const iron = atmosphericEntry({diameterM: 40, densityKgM3: 8000, speedMs: 20000, angleDeg: 45})
  expect(iron.outcome).toBe('fragmented-impact')
  expect(Math.round(100 * (1 - iron.groundSpeedMs / 20000))).toBe(50)
  // Their 75 m stony body of 2000 kg/m³ starts to break up near 66 km (at 17 km/s) and bursts in the air.
  const stony = atmosphericEntry({diameterM: 75, densityKgM3: 2000, speedMs: 17000, angleDeg: 45})
  expect(stony.outcome).toBe('airburst')
  expect(Math.abs(stony.breakupAltitudeM! - 66000)).toBeLessThan(1500)
  // Chelyabinsk (19 m, 3300 kg/m³, 19 km/s, 18°): about 500 kt bursting near 30 km (Popova et al. 2013: peak 27–30 km).
  const ch = atmosphericEntry({diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18})
  expect(ch.outcome).toBe('airburst')
  expect(ch.energyJ / KILOTON_TNT_J).toBeGreaterThan(450)
  expect(ch.energyJ / KILOTON_TNT_J).toBeLessThan(560)
  expect(ch.burstAltitudeM!).toBeGreaterThan(25000)
  expect(ch.burstAltitudeM!).toBeLessThan(36000)
  expect(ch.blastEnergyJ).toBe(ch.energyJ)
  // A small strong body lands whole (Iƒ ≥ 1) and a 1.75 km body barely slows.
  expect(atmosphericEntry({diameterM: 2, densityKgM3: 7800, speedMs: 12000, angleDeg: 60, strengthPa: 5e8}).outcome).toBe('intact')
  const ries = atmosphericEntry({diameterM: 1750, densityKgM3: 2700, speedMs: 20000, angleDeg: 45})
  expect(ries.groundSpeedMs / 20000).toBeGreaterThan(.99)
  // Airless: no breakup, nothing lost.
  const airless = atmosphericEntry({diameterM: 75, densityKgM3: 2000, speedMs: 17000, angleDeg: 45}, {atmosphere: {surfaceDensityKgM3: 0, scaleHeightM: 8000}})
  expect(airless.outcome).toBe('intact')
  expect(airless.groundSpeedMs).toBe(17000)
  for (const bad of [{diameterM: 0}, {speedMs: -1}, {angleDeg: 0}, {angleDeg: 91}, {strengthPa: 0}])
    expect(() => atmosphericEntry({diameterM: 10, densityKgM3: 3000, speedMs: 15000, angleDeg: 45, ...bad})).toThrow(RangeError)
})

test('the integrated trajectory agrees with the closed form where they share assumptions and states its error', () => {
  const cases = [{diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18}, {diameterM: 60, densityKgM3: 3000, speedMs: 15000, angleDeg: 45},
    {diameterM: 75, densityKgM3: 2000, speedMs: 17000, angleDeg: 45}]
  for (const c of cases) {
    const closed = atmosphericEntry(c)
    // Straight path, no gravity, no ablation, flat: the assumptions of eqs. 8–18.
    const plain = entryTrajectory(c, {gravity: false, heatTransferCoefficient: 0, planetRadiusM: Infinity, errorEstimate: true})
    expect(plain.outcome).toBe('airburst')
    // Breakup: eq. 11 approximates the root of eq. 10, which the integration finds within a step.
    expect(Math.abs(plain.breakupAltitudeM! - closed.breakupAltitudeM!)).toBeLessThan(200)
    // Burst: eq. 15 is an approximation to the pancake ODE; they differ by under 2.5 km.
    expect(Math.abs(plain.burstAltitudeM! - closed.burstAltitudeM!)).toBeLessThan(2500)
    // The RK4 error of the burst altitude is far below that model difference.
    expect(plain.error!.burstAltitudeM!).toBeLessThan(50)
    // Energy: what was deposited plus what remains equals the entry energy (no gravity: kinetic only).
    const last = plain.samples[plain.samples.length - 1]
    expect(rel(plain.depositedJ + .5 * last.massKg * last.speedMs ** 2, plain.energyJ)).toBeLessThan(1e-9)
  }
  // With gravity and ablation the Chelyabinsk peak deposition lies at 27–36 km and nearly all energy goes to the air.
  const ch = entryTrajectory(cases[0], {errorEstimate: true})
  expect(ch.peakDepositionAltitudeM).toBeGreaterThan(27000)
  expect(ch.peakDepositionAltitudeM).toBeLessThan(36000)
  expect(ch.depositedJ / ch.energyJ).toBeGreaterThan(.99)
  expect(ch.error!.depositedJ / ch.energyJ).toBeLessThan(1e-3)
  // Ablation removes mass: a 1 m body at 20 km/s loses most of it.
  const small = entryTrajectory({diameterM: 1, densityKgM3: 3300, speedMs: 20000, angleDeg: 45, strengthPa: 1e9})
  expect(small.samples[small.samples.length - 1].massKg / small.samples[0].massKg).toBeLessThan(.5)
})

test('blast overpressure follows the 1 kt fits, yield scaling and the Glasstone–Dolan table', () => {
  const kt = KILOTON_TNT_J
  // Table 4 of Collins et al.: the surface-burst fit (eq. 54) passes through the 1 kt distances within 25 %.
  for (const row of BLAST_DAMAGE) expect(rel(blastOverpressurePa(kt, row.distance1ktM), row.pressurePa)).toBeLessThan(.25)
  // Eq. 54 at its crossover point: p(r_x) = p_x.
  expect(blastOverpressurePa(kt, 290)).toBeCloseTo(75000, 6)
  // Yield scaling: 1 Mt at 10 r gives the 1 kt value at r.
  expect(rel(blastOverpressurePa(1000 * kt, 4000), blastOverpressurePa(kt, 400))).toBeLessThan(1e-12)
  // The range inverts the pressure.
  const range = overpressureRangeM(1000 * kt, 20000)
  expect(rel(blastOverpressurePa(1000 * kt, range), 20000)).toBeLessThan(1e-6)
  // Airburst: the regular-reflection region (eq. 55) inside r_m1 and the surface law beyond it; no Mach region above 550 m.
  const zb = 300, rm = 550 * zb / (1.2 * (550 - zb))
  expect(blastOverpressurePa(kt, .5 * rm, zb)).toBeCloseTo(3.14e11 * zb ** -2.6 * Math.exp(-34.87 * zb ** -1.73 * .5 * rm), 3)
  expect(blastOverpressurePa(kt, 1.5 * rm, zb)).toBe(blastOverpressurePa(kt, 1.5 * rm))
  // Wind (eq. 59): 0.80 bar blows at 145 m/s (Collins et al. table 6, Ries at 200 km); zero overpressure, no wind.
  expect(blastWindMs(0)).toBe(0)
  expect(Math.round(blastWindMs(80000))).toBe(145)
  // Free air (Kinney & Graham): meets the airburst fit under a 550 m scaled burst within 5 %.
  expect(rel(freeAirOverpressurePa(kt, 550), blastOverpressurePa(kt, 0, 550))).toBeLessThan(.05)
  // Chelyabinsk under 'auto': a few kPa under the burst where the fit gives almost nothing.
  const ch = atmosphericEntry({diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18})
  expect(blastOverpressurePa(ch.energyJ, 0, ch.burstAltitudeM!)).toBeLessThan(500)
  const auto = blastOverpressurePa(ch.energyJ, 0, ch.burstAltitudeM!, {model: 'auto'})
  expect(auto).toBeGreaterThan(1000)
  expect(auto).toBeLessThan(5000)
  expect(blastOverpressurePa(ch.energyJ, 0, ch.burstAltitudeM!, {model: 'auto', reflection: 2})).toBeCloseTo(2 * auto, 6)
  expect(() => blastOverpressurePa(-1, 0)).toThrow(RangeError)
  expect(() => blastOverpressurePa(kt, 0, 0, {model: 'free-air', reflection: 3})).toThrow(RangeError)
})

test('thermal radiation follows eqs. 32–39 and the bolide efficiency', () => {
  // Fireball radius of Chicxulub's 1.65 × 10²⁴ J: 236 km (Collins et al. table 6).
  expect(Math.abs(fireballRadiusM(1.65e24) - 236000)).toBeLessThan(1000)
  // Eq. 34 on flat ground: η E / 2πr².
  expect(thermalExposureJm2(1e18, 1e4, {planetRadiusM: Infinity})).toBeCloseTo(3e-3 * 1e18 / (2 * Math.PI * 1e8), 3)
  // The horizon cuts the fireball: beyond it nothing arrives.
  expect(thermalExposureJm2(1e18, 5e5)).toBe(0)
  // Eq. 39: the thresholds grow as E^(1/6).
  expect(thermalThresholdJm2('clothing', 1000 * KILOTON_TNT_J)).toBeCloseTo(1e6, 6)
  expect(rel(thermalThresholdJm2('clothing', 64e3 * KILOTON_TNT_J), 2e6)).toBeLessThan(1e-12)
  // Brown et al. 2002: 9 % at 1 kt, about 19 % at 500 kt (Chelyabinsk), 22 % at 1 Mt.
  expect(bolideLuminousEfficiency(KILOTON_TNT_J)).toBeCloseTo(.0925, 3)
  expect(bolideLuminousEfficiency(1000 * KILOTON_TNT_J)).toBeGreaterThan(.2)
  // The range inverts the exposure.
  const r = thermalRangeM(1e21, 'thirdDegreeBurns')
  expect(rel(thermalExposureJm2(1e21, r), thermalThresholdJm2('thirdDegreeBurns', 1e21))).toBeLessThan(1e-6)
  // An airburst point source: η E / 4πD².
  expect(thermalExposureJm2(1e15, 0, {burstAltitudeM: 1e4, luminousEfficiency: .1, planetRadiusM: Infinity})).toBeCloseTo(.1 * 1e15 / (4 * Math.PI * 1e8), 3)
})

// ---- 2. Craters -----------------------------------------------------------------------------------------------------

test('crater scaling reproduces the final diameters of Collins et al. table 6', () => {
  // Ries: 1.75 km stony at 20 km/s, 45°, crystalline target 2750 kg/m³: complex, 23.7 km.
  // Chicxulub: 18 km: 186 km. Barringer: 40 m iron at the 50 %-slowed 10 km/s into sediment 2500 kg/m³: simple, 1.2 km.
  for (const model of ['collins', 'pi-group'] as const) {
    const ries = craterScaling({impactorDiameterM: 1750, impactorDensityKgM3: 2700, speedMs: 20000, gravityMs2: 9.81, targetDensityKgM3: 2750, model})
    expect(ries.morphology).toBe('complex')
    expect(rel(ries.finalDiameterM, 23700)).toBeLessThan(.02)
    const chicxulub = craterScaling({impactorDiameterM: 18000, impactorDensityKgM3: 2700, speedMs: 20000, gravityMs2: 9.81, targetDensityKgM3: 2750, model})
    expect(rel(chicxulub.finalDiameterM, 186000)).toBeLessThan(.02)
    const barringer = craterScaling({impactorDiameterM: 40, impactorDensityKgM3: 8000, speedMs: 9957, gravityMs2: 9.81, targetDensityKgM3: 2500, model})
    expect(barringer.morphology).toBe('simple')
    expect(rel(barringer.finalDiameterM, 1200)).toBeLessThan(model === 'collins' ? .03 : .12)
  }
  // The π-group rock H₁ = 0.65 stays within 4 % of eq. 21 from 100 m to 10 km bodies.
  for (const L of [100, 300, 1000, 3000, 10000]) {
    const a = craterScaling({impactorDiameterM: L, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81, model: 'collins'})
    const b = craterScaling({impactorDiameterM: L, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81})
    expect(rel(b.transientDiameterM, a.transientDiameterM)).toBeLessThan(.04)
  }
})

test('crater shape, regimes, transition and melt follow their definitions', () => {
  const c = craterScaling({impactorDiameterM: 1000, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81})
  expect(c.transientDepthM).toBeCloseTo(c.transientDiameterM / (2 * Math.SQRT2), 9)
  expect(c.transientVolumeM3).toBeCloseTo(Math.PI * c.transientDiameterM ** 3 / (16 * Math.SQRT2), 0)
  expect(c.meltVolumeM3).toBeCloseTo(8.9e-12 * c.energyJ * Math.SQRT1_2, -3)
  expect(c.meltSheetThicknessM).toBeCloseTo(4 * c.meltVolumeM3 / (Math.PI * c.transientDiameterM ** 2), 6)
  // Simple craters are about 1:5 deep; the transition scales as 1/g (Moon: about 19 km).
  const simple = craterScaling({impactorDiameterM: 50, impactorDensityKgM3: 3000, speedMs: 15000, gravityMs2: 9.81})
  expect(simple.morphology).toBe('simple')
  expect(simple.finalDepthM / simple.finalDiameterM).toBeGreaterThan(.15)
  expect(simple.finalDepthM / simple.finalDiameterM).toBeLessThan(.25)
  expect(craterScaling({impactorDiameterM: 50, impactorDensityKgM3: 3000, speedMs: 15000, gravityMs2: 1.62}).transitionDiameterM).toBeCloseTo(3200 * 9.81 / 1.62, 6)
  // Strength: a centimetre bead in rock is strength-dominated, a kilometre body gravity-dominated; sand has no strength.
  expect(craterScaling({impactorDiameterM: .01, impactorDensityKgM3: 2700, speedMs: 5000, gravityMs2: 9.81}).regime).toBe('strength')
  expect(c.regime).toBe('gravity')
  expect(craterScaling({impactorDiameterM: .01, impactorDensityKgM3: 2700, speedMs: 5000, gravityMs2: 9.81, target: 'sand'}).regime).toBe('gravity')
  // Water: eq. 21 with 1.365.
  const water = craterScaling({impactorDiameterM: 1000, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81, model: 'collins', water: true, target: 'water'})
  const rockCollins = craterScaling({impactorDiameterM: 1000, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81, model: 'collins', targetDensityKgM3: 1000})
  expect(water.transientDiameterM / rockCollins.transientDiameterM).toBeCloseTo(1.365 / 1.161, 9)
  // A giant impact melts more than its crater holds: a melt province, for transient craters over 1500 km (Collins et al.).
  const giant = craterScaling({impactorDiameterM: 3e6, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81})
  expect(giant.meltProvince).toBe(true)
  expect(giant.transientDiameterM).toBeGreaterThan(1.5e6)
  expect(craterScaling({impactorDiameterM: 1e5, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81}).meltProvince).toBe(false)
  expect(Object.isFrozen(CRATER_TARGETS.rock)).toBe(true)
  expect(() => craterScaling({impactorDiameterM: 1, impactorDensityKgM3: 3000, speedMs: 1, gravityMs2: 0})).toThrow(RangeError)
})

// ---- 3. Ejecta ------------------------------------------------------------------------------------------------------

test('ballistic flight on a sphere tends to the flat range and has the closed-form 45° range', () => {
  const flat = ballisticFlight(100, 45, 9.81, Infinity), round = ballisticFlight(100, 45, 9.81, 6.371e6)
  expect(flat.rangeM).toBeCloseTo(100 * 100 / 9.81, 9)
  expect(rel(round.rangeM, flat.rangeM)).toBeLessThan(1e-3)
  expect(rel(round.flightS, flat.flightS)).toBeLessThan(1e-3)
  // Collins et al. eq. 52 at 45°: v² = 2gR tan(Φ/2) / (1 + tan(Φ/2)).
  const v = 4000, f = ballisticFlight(v, 45, 9.81, 6.371e6), tan = Math.tan(f.rangeAngleRad / 2)
  expect(rel(v * v, 2 * 9.81 * 6.371e6 * tan / (1 + tan))).toBeLessThan(1e-9)
  // Vertical: the radial orbit tends to 2v/g.
  expect(rel(ballisticFlight(50, 90, 9.81, 6.371e6).flightS, 2 * 50 / 9.81)).toBeLessThan(1e-4)
  expect(ballisticFlight(12000, 45, 9.81, 6.371e6).escapes).toBe(true)
})

test('the Housen–Holsapple ejecta deposit falls about as r^-3, like McGetchin, and feeds the shock plume', () => {
  const impact = {impactorDiameterM: 1000, impactorDensityKgM3: 3000, speedMs: 20000, gravityMs2: 9.81}
  const crater = craterScaling(impact), ej = ejectaDistribution(crater, impact)
  // M(<x) at n₂R does not exceed the crater mass (k/k_crater < 1, Housen & Holsapple §6).
  expect(ej.totalKg).toBeLessThan(crater.transientVolumeM3 * crater.target.densityKgM3)
  expect(ej.totalKg).toBeGreaterThan(.5 * crater.transientVolumeM3 * crater.target.densityKgM3)
  // The launch law: M(>v) ∝ v^(−3μ) in the power-law range.
  const v1 = 2000, v2 = 4000, slope = Math.log(ej.massFasterThan(v2) / ej.massFasterThan(v1)) / Math.log(2)
  expect(Math.abs(slope + 3 * .55)).toBeLessThan(.1)
  // Thickness exponent between 4 and 16 transient diameters on a flat planet: about −2.8 (−3μ/2 − 2).
  const D = crater.transientDiameterM, k = Math.log(ej.thicknessAt(16 * D) / ej.thicknessAt(4 * D)) / Math.log(4)
  expect(k).toBeGreaterThan(-3.1)
  expect(k).toBeLessThan(-2.5)
  // Within a factor of 2 of eq. 47 there; McGetchin's law is the same power.
  expect(ej.thicknessAt(8 * D) / ejectaThicknessM(D, 8 * D)).toBeGreaterThan(.5)
  expect(ej.thicknessAt(8 * D) / ejectaThicknessM(D, 8 * D)).toBeLessThan(2)
  expect(mcGetchinThicknessM(1000, 2000) / mcGetchinThicknessM(1000, 4000)).toBeCloseTo(8, 9)
  // Eq. 47 integrated beyond the transient rim holds about the transient volume.
  const rim = D / 2 * (1 + 1 / 14.1 * 2 * Math.SQRT2), volume = 2 * Math.PI * D ** 4 / (112 * rim)
  expect(volume / crater.transientVolumeM3).toBeGreaterThan(.6)
  expect(volume / crater.transientVolumeM3).toBeLessThan(1.1)
  // Escape: on Earth some of the fastest ejecta leave.
  const round = ejectaDistribution(crater, impact, {planetRadiusM: 6.371e6})
  expect(round.escapedKg).toBeGreaterThan(0)
  expect(round.escapedKg).toBeLessThan(1e-2 * round.totalKg)
  // Plume: the fallback uses the target's μ, the blanket the continuous ejecta radius; the plume accepts them.
  const settings = plumeSettingsFromCrater(crater, ej, impact.speedMs)
  expect(settings.fallback.mu).toBe(.55)
  expect(settings.blanket.radiusM).toBe(crater.finalDiameterM)
  const plume = shockPlume({energyJ: crater.energyJ, speedMs: impact.speedMs, gravityMs2: 9.81, fallback: settings.fallback, blanket: settings.blanket})
  expect(plume.blanket!.radiusM).toBe(crater.finalDiameterM)
})

// ---- 4. Thermal evolution -------------------------------------------------------------------------------------------

test('the melt sheet conducts as the half-space solution and freezes as the Neumann Stefan solution', () => {
  // Half-space without phase change, surface held at 300 K from 1300 K: q = k ΔT / √(π κ t).
  const solid = {latentHeat: 0, solidusK: 5000, liquidusK: 5000}
  const conduct = meltSheetCooling({thicknessM: 100, temperatureK: 1300, material: solid, surfaceK: 300, substrateThicknessM: 0, bottom: 'insulated',
    cells: 100, endSeconds: 2e9, skipErrorEstimate: true})
  const kappa = 2 / (2800 * 1200)
  for (const t of [3e8, 1e9, 2e9]) expect(rel(conduct.at(t).fluxWm2, 2 * 1000 / Math.sqrt(Math.PI * kappa * t))).toBeLessThan(.01)
  expect(conduct.energyResidual).toBeLessThan(1e-12)
  // Stefan: melt at T_m = 1500 K, surface 500 K, St = c ΔT / L = 3: the front s = 2λ√(κt), λ e^(λ²) erf λ = St / √π.
  const erf = (x: number) => {const t = 1 / (1 + .3275911 * x); return 1 - t * (.254829592 + t * (-.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x)}
  let lo = 0, hi = 3
  for (let i = 0; i < 100; i++) {const mid = (lo + hi) / 2; if (mid * Math.exp(mid * mid) * erf(mid) < 3 / Math.sqrt(Math.PI)) lo = mid; else hi = mid}
  const lambda = lo
  const stefan = meltSheetCooling({thicknessM: 100, temperatureK: 1500 + 1e-6, material: {solidusK: 1500, liquidusK: 1500, latentHeat: 4e5},
    surfaceK: 500, substrateThicknessM: 0, bottom: 'insulated', endSeconds: 4e9})
  for (const t of [1e9, 2e9, 4e9]) {
    const front = 100 - stefan.at(t).moltenThicknessM, exact = 2 * lambda * Math.sqrt(kappa * t)
    expect(rel(front, exact)).toBeLessThan(.01)
  }
  expect(stefan.error!.meltFraction).toBeLessThan(.01)
})

test('a radiating melt sheet crusts, freezes, conserves energy and states its error', () => {
  const sheet = meltSheetCooling({thicknessM: 100, temperatureK: 2000})
  expect(sheet.energyResidual).toBeLessThan(1e-12)
  // A 100 m basalt sheet on cold rock freezes in decades to a century.
  expect(sheet.solidifiedS / YEAR).toBeGreaterThan(30)
  expect(sheet.solidifiedS / YEAR).toBeLessThan(300)
  expect(sheet.error!.solidifiedS / sheet.solidifiedS).toBeLessThan(.01)
  // The crust thickens and the surface cools.
  const a = sheet.at(YEAR), b = sheet.at(10 * YEAR)
  expect(b.crustThicknessM).toBeGreaterThan(a.crustThicknessM)
  expect(b.surfaceK).toBeLessThan(a.surfaceK)
  expect(sheet.at(sheet.solidifiedS).meltFraction).toBe(0)
  // Halving the cells: the Richardson estimate is consistent with second-order convergence.
  const fine = meltSheetCooling({thicknessM: 100, temperatureK: 2000, cells: 120, skipErrorEstimate: true})
  expect(Math.abs(fine.solidifiedS - sheet.solidifiedS)).toBeLessThan(2 * sheet.error!.solidifiedS + 2 * sheet.timeStepS)
  // Internal heating keeps the column warmer.
  const heated = meltSheetCooling({thicknessM: 100, temperatureK: 2000, heatingWm3: .1, skipErrorEstimate: true})
  expect(heated.solidifiedS).toBeGreaterThan(sheet.solidifiedS)
  expect(heated.energyResidual).toBeLessThan(1e-12)
  expect(sheet.secondsTo(400)).toBeGreaterThan(0)
  expect(() => meltSheetCooling({thicknessM: 0, temperatureK: 2000})).toThrow(RangeError)
})

test('a magma ocean cools as the radiative closed form when convection is fast, and tidal heating holds it', () => {
  // Very low viscosity: the surface follows the interior, M c dT/dt = −A εσT⁴, T = T₀(1 + 3AεσT₀³t/(Mc))^(−1/3).
  const options = {depthM: 1e5, planetRadiusM: 1.7374e6, gravityMs2: 1.62, temperatureK: 2500,
    material: {viscosityPas: 1e-30, latentHeat: 0, solidusK: 100, liquidusK: 200}, endSeconds: 1e9, tolerance: 1e-9}
  const fast = magmaOceanCooling(options)
  const A = 4 * Math.PI * 1.7374e6 ** 2, M = fast.massKg, c = 1200, k = 3 * A * .95 * SIGMA * 2500 ** 3 / (M * c)
  for (const t of [1e6, 1e8, 1e9]) expect(rel(fast.at(t).temperatureK, 2500 * (1 + k * t) ** (-1 / 3))).toBeLessThan(1e-3)
  expect(fast.errorK).toBeLessThan(1)
  // The default lunar magma ocean (peridotite, 0.1 Pa s) reaches the rheological transition within a few thousand years.
  const moon = magmaOceanCooling({depthM: 5e5, planetRadiusM: 1.7374e6, gravityMs2: 1.62, temperatureK: 2200})
  expect(moon.rheologicalTransitionS / YEAR).toBeGreaterThan(10)
  expect(moon.rheologicalTransitionS / YEAR).toBeLessThan(1e5)
  expect(moon.at(moon.rheologicalTransitionS).meltFraction).toBeCloseTo(.4, 2)
  // Steady heating equal to the radiated power at 1900 K holds the ocean there.
  const at = magmaOceanCooling({depthM: 5e5, planetRadiusM: 1.7374e6, gravityMs2: 1.62, temperatureK: 1900, endSeconds: 1})
  const power = A * at.at(0).fluxWm2
  const held = magmaOceanCooling({depthM: 5e5, planetRadiusM: 1.7374e6, gravityMs2: 1.62, temperatureK: 2200, heatingW: power, endSeconds: 1e12})
  expect(held.rheologicalTransitionS).toBe(Infinity)
  expect(Math.abs(held.at(1e12).temperatureK - 1900)).toBeLessThan(1)
  expect(() => magmaOceanCooling({depthM: 2e6, planetRadiusM: 1e6, gravityMs2: 1, temperatureK: 2000})).toThrow(RangeError)
})

// ---- 5. Tidal heating -----------------------------------------------------------------------------------------------

test('tidal heating gives Io its 10^14 W and hooks to the tide module', () => {
  // Io: k₂/Q = 0.015 (Lainey et al. 2009), e = 0.0041: about 9 × 10¹³ W (observed heat flow about 10¹⁴ W).
  const io = tidalHeating({primaryMassKg: 1.898e27, massKg: 8.93e22, radiusM: 1.8216e6, semiMajorAxisM: 4.217e8, eccentricity: .0041, k2OverQ: TIDAL_RESPONSE.io})
  expect(io.powerW).toBeGreaterThan(8e13)
  expect(io.powerW).toBeLessThan(1.1e14)
  expect(io.fluxWm2).toBeCloseTo(io.powerW / (4 * Math.PI * 1.8216e6 ** 2), 9)
  // (21/2)(k₂/Q)(nR)⁵e²/G (M/(M + m))², which is the same with n² a³ = G(M + m).
  const n = io.meanMotionRadS
  expect(rel(io.eccentricityW, 10.5 * .015 * (n * 1.8216e6) ** 5 * .0041 ** 2 / 6.6743e-11 * (1.898e27 / (1.898e27 + 8.93e22)) ** 2)).toBeLessThan(1e-9)
  // Obliquity adds (3/2)(k₂/Q) G M² R⁵ n sin²ε / a⁶; a circular orbit with no tilt dissipates nothing.
  expect(tidalHeating({primaryMassKg: 1.898e27, radiusM: 1.8216e6, semiMajorAxisM: 4.217e8, eccentricity: 0, k2OverQ: .015}).powerW).toBe(0)
  const tilt = tidalHeating({primaryMassKg: 1.898e27, radiusM: 1.8216e6, semiMajorAxisM: 4.217e8, eccentricity: .0041, obliquityRad: .01, k2OverQ: .015})
  expect(tilt.obliquityW / tilt.eccentricityW).toBeCloseTo(1.5 * Math.sin(.01) ** 2 / (10.5 * .0041 ** 2), 9)
  // From positions and velocities: a body at periapsis of an e = 0.0041 orbit.
  const mu = 6.6743e-11 * (1.898e27 + 8.93e22), a = 4.217e8, e = .0041, rp = a * (1 - e), vp = Math.sqrt(mu * (1 + e) / rp)
  const at = tidalHeatingAt({x: rp, y: 0, vx: 0, vy: vp, mass: 8.93e22, radius: 1.8216e6}, {x: 0, y: 0, vx: 0, vy: 0, mass: 1.898e27}, .015)
  expect(rel(at.semiMajorAxisM, a)).toBeLessThan(1e-9)
  expect(rel(at.eccentricity, e)).toBeLessThan(1e-6)
  expect(rel(at.powerW, io.powerW)).toBeLessThan(1e-5)
  expect(() => tidalHeatingAt({x: 1e9, y: 0, vx: 0, vy: 1e6, mass: 1, radius: 1}, {x: 0, y: 0, vx: 0, vy: 0, mass: 1e20}, .01)).toThrow(RangeError)
})

test('the Maxwell Love number spans the elastic and fluid limits of elasticLoveNumbers', () => {
  const mu = 6e10, rho = 3500, R = 1.8216e6, w = 4.11e-5
  const elastic = elasticLoveNumbers(mu, rho, R)
  const stiff = maxwellLoveNumber(mu, Infinity, rho, R, w)
  expect(stiff.real).toBeCloseTo(elastic.k2, 12)
  expect(stiff.imag).toBe(-0)
  expect(maxwellLoveNumber(mu, 1e-3, rho, R, w).real).toBeCloseTo(1.5, 9)
  // Dissipation peaks near ηω = μ / (1 + 19μ/2ρgR) at about (3/4) s / (1 + s), s = 19μ/2ρgR, and falls on both sides.
  const s = elastic.effectiveRigidity, peak = mu / ((1 + s) * w)
  const q = (eta: number) => maxwellLoveNumber(mu, eta, rho, R, w).k2OverQ
  expect(q(peak)).toBeGreaterThan(q(peak / 10))
  expect(q(peak)).toBeGreaterThan(q(peak * 10))
  let best = 0, bestEta = 0
  for (let i = 0; i <= 400; i++) {const eta = peak * 10 ** (-2 + i / 100); if (q(eta) > best) {best = q(eta); bestEta = eta}}
  expect(bestEta / peak).toBeGreaterThan(.5)
  expect(bestEta / peak).toBeLessThan(2)
  expect(rel(best, .75 * s / (1 + s))).toBeLessThan(.05)
})

// ---- The chain and the packaging ------------------------------------------------------------------------------------

test('impactEffects chains entry, blast, thermal, crater, ejecta, plume and melt as Collins et al. table 6', () => {
  // Ries-scale at 200 km (Collins et al. table 6): overpressure 0.80 bar, wind 145 m/s, thermal exposure 14.8 MJ/m².
  const ries = impactEffects({impactor: {diameterM: 1750, densityKgM3: 2700, speedMs: 20000, angleDeg: 45}, targetDensityKgM3: 2750})
  expect(ries.outcome).toBe('fragmented-impact')
  expect(rel(ries.crater!.finalDiameterM, 23700)).toBeLessThan(.02)
  const p = ries.overpressureAt(2e5)
  expect(rel(p, 8e4)).toBeLessThan(.1)
  expect(rel(blastWindMs(p), 145)).toBeLessThan(.1)
  expect(rel(ries.thermalAt(2e5), 14.8e6)).toBeLessThan(.01)
  expect(ries.thermal.length).toBe(2)
  expect(ries.plume!.fallback).toEqual(plumeSettingsFromCrater(ries.crater!, ries.ejecta!, ries.speedMs).fallback)
  expect(ries.meltSheet!.thicknessM).toBe(ries.crater!.meltSheetThicknessM)
  // Chelyabinsk: an airburst with no crater, about 2 kPa under the burst (below every default damage level) and no burns.
  const ch = impactEffects({impactor: {diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18}})
  expect(ch.outcome).toBe('airburst')
  expect(ch.crater).toBeNull()
  expect(ch.plume).toBeNull()
  expect(ch.overpressureAt(0)).toBeGreaterThan(1000)
  expect(ch.thermal.every(t => t.rangeM === 0)).toBe(true)
  // Barringer-scale iron below 15 km/s: no fireball, a simple crater.
  const iron = impactEffects({impactor: {diameterM: 40, densityKgM3: 8000, speedMs: 20000, angleDeg: 45}, targetDensityKgM3: 2500, craterModel: 'collins'})
  expect(iron.thermal).toEqual([])
  expect(iron.crater!.morphology).toBe('simple')
  // The trajectory model runs the same chain.
  const traj = impactEffects({impactor: {diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18}, entryModel: 'trajectory'})
  expect(traj.outcome).toBe('airburst')
  expect(traj.trajectory!.burstAltitudeM).toBe(traj.burstAltitudeM)
  // Airless Moon: straight to the crater.
  const moon = impactEffects({impactor: {diameterM: 100, densityKgM3: 3000, speedMs: 15000, angleDeg: 45}, planet: {radiusM: 1.7374e6, gravityMs2: 1.62, atmosphere: null}})
  expect(moon.entry).toBeNull()
  expect(moon.speedMs).toBe(15000)
})

test('the 0.49 entries load without the kernel and ./physics re-exports them', async () => {
  const pkg = await Bun.file(new URL('../../package.json', import.meta.url)).json() as {exports: Record<string, {types: string, import: string}>}
  const entries = [['./physics/entry', 'entry'], ['./physics/blast', 'blast'], ['./physics/crater', 'crater'], ['./physics/ejecta', 'ejecta'],
    ['./physics/thermal-evolution', 'thermalEvolution'], ['./physics/tidal-heating', 'tidalHeating']]
  for (const [path, file] of entries) {
    expect(pkg.exports[path]?.types).toBe(`./dist/types/physics/${file}.d.ts`)
    const source = await Bun.file(new URL(`../../src/physics/${file}.ts`, import.meta.url)).text()
    for (const [, from] of source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm))
      expect(['./entry', './crater', './shockPlume', './contract', './tide', '../core/physicalConstants']).toContain(from)
  }
  expect(pkg.exports['./simulation/impact-effects']?.types).toBe('./dist/types/simulation/impactEffects.d.ts')
  expect(physics.atmosphericEntry).toBe(atmosphericEntry)
  expect(physics.craterScaling).toBe(craterScaling)
  expect(physics.meltSheetCooling).toBe(meltSheetCooling)
  expect(physics.tidalHeating).toBe(tidalHeating)
})
