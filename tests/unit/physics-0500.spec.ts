import {expect, test} from 'bun:test'
import * as physics from '../../src/physics'
import {impactSeismicMagnitude, seismicEnergyJ, IMPACT_SEISMIC_EFFICIENCY} from '../../src/physics/seismic'
import {impactTsunami, oceanVaporization, PHOTIC_DEPTH_M, SEAWATER_DENSITY_KG_M3, SEAWATER_VAPORIZATION_J_KG, steamRainoutS, waterLayerSpeedMs} from '../../src/physics/impactOcean'
import {AEROSOL_BACKSCATTER, aerosolForcingShare, aerosolOpticalDepth, aerosolTransmission, globalAerosolShare, IMPACT_AEROSOL_OPTICS, impactAerosolLoading,
  IMPACTOR_SULFUR, sootEquivalentKg} from '../../src/physics/aerosols'
import {boxClimate, co2AirborneFraction, co2Response, co2WarmingK, CO2_IMPULSE_RESPONSE} from '../../src/physics/energyBalance'
import {impactClimate} from '../../src/simulation/impactClimate'
import {disruptionOutcome} from '../../src/simulation/disruption'
import {shockPlume} from '../../src/physics/shockPlume'
import {impactEffects} from '../../src/simulation/impactEffects'

const YEAR = 365.25 * 86400, G = 6.6743e-11
const EARTH = {radiusM: 6.371e6, insolationWm2: 1361, oceanShare: .71}
const EARTH_MASS = 5.972e24, EARTH_G = G * EARTH_MASS / EARTH.radiusM ** 2, OCEAN_M = 3682

test('seismic magnitude is Collins et al. eq. 40 at the default efficiency and Gutenberg–Richter around it', () => {
  for (const E of [1e15, 4.184e15, 1e20, 4.2e23]) expect(impactSeismicMagnitude(E)).toBe(.67 * Math.log10(E) - 5.87)
  // Chicxulub, about 4 × 10²³ J: magnitude near 10.
  expect(impactSeismicMagnitude(4.2e23)).toBeCloseTo(9.96, 2)
  // Ten times the efficiency raises the magnitude by 0.67; see below.
  expect(impactSeismicMagnitude(1e20, 10 * IMPACT_SEISMIC_EFFICIENCY) - impactSeismicMagnitude(1e20)).toBeCloseTo(.67, 12)
  const M = impactSeismicMagnitude(1e20)
  // Eq. 40 rounds 2/3 to 0.67: the round trip is within 0.1 in log₁₀ E_s at 10²⁰ J.
  expect(Math.abs(Math.log10(seismicEnergyJ(M) / (IMPACT_SEISMIC_EFFICIENCY * 1e20)))).toBeLessThan(.1)
  expect(() => impactSeismicMagnitude(0)).toThrow(RangeError)
  expect(() => impactSeismicMagnitude(1e20, 2)).toThrow(RangeError)
})

test('the water layer slows the impactor by drag, more for small bodies and grazing paths', () => {
  const base = {speedMs: 20000, impactorDiameterM: 1000, impactorDensityKgM3: 3000, waterDepthM: OCEAN_M, angleDeg: 45}
  const v = waterLayerSpeedMs(base)
  expect(v).toBeCloseTo(20000 * Math.exp(-3 * 1000 * .877 * OCEAN_M / (2 * 3000 * 1000 * Math.SQRT1_2)), 9)
  // Doomsday 0.49 aftermath, same inputs: 2,038.89 m/s.
  expect(v).toBeCloseTo(2038.8866, 3)
  expect(waterLayerSpeedMs({...base, waterDepthM: 0})).toBe(20000)
  expect(waterLayerSpeedMs({...base, impactorDiameterM: 10000})).toBeGreaterThan(v)
  expect(waterLayerSpeedMs({...base, angleDeg: 15})).toBeLessThan(v)
  expect(() => waterLayerSpeedMs({...base, angleDeg: 0})).toThrow(RangeError)
})

test('impact tsunami: cavity, amplitude, 1/r decay, Green shoaling and closed-form reach', () => {
  const t = impactTsunami({speedMs: 20000, impactorDiameterM: 1000, impactorDensityKgM3: 3000, oceanDepthM: OCEAN_M, gravityMs2: EARTH_G, angleDeg: 45, planetRadiusM: EARTH.radiusM})
  // Doomsday 0.49 report §5, "1 km, ocean": 10 m run-up to 6,910 km, 69 m at 1,000 km.
  expect(t.cavityDiameterM).toBeCloseTo(18121.341, 2)
  // The cavity (6.4 km deep) reaches the floor: the wave starts at half the water depth.
  expect(t.cavityDepthM).toBeGreaterThan(OCEAN_M)
  expect(t.initialAmplitudeM).toBe(.5 * OCEAN_M)
  expect(t.reachM(10) / 1e3).toBeCloseTo(6910.47, 1)
  expect(t.runupAt(1e6)).toBeCloseTo(69.105, 2)
  expect(t.speedMs).toBeCloseTo(Math.sqrt(EARTH_G * OCEAN_M), 9)
  expect(t.runupAt(t.reachM(10))).toBeCloseTo(10, 9)
  expect(t.amplitudeAt(2e6) / t.amplitudeAt(1e6)).toBeCloseTo(.5, 12)
  expect(t.amplitudeAt(t.cavityDiameterM / 4)).toBe(t.initialAmplitudeM)
  expect(t.arrivalS(1e6)).toBeCloseTo(1e6 / t.speedMs, 9)
  // A wave larger than the water: the start is capped by the depth; ranges cap at half the circumference.
  const small = impactTsunami({speedMs: 15000, impactorDiameterM: 100, impactorDensityKgM3: 3000, oceanDepthM: OCEAN_M, gravityMs2: EARTH_G})
  expect(small.initialAmplitudeM).toBeCloseTo(.5 * small.cavityDepthM, 9)
  const big = impactTsunami({speedMs: 20000, impactorDiameterM: 10000, impactorDensityKgM3: 3000, oceanDepthM: OCEAN_M, gravityMs2: EARTH_G, angleDeg: 60, planetRadiusM: EARTH.radiusM})
  expect(big.reachM(10)).toBe(Math.PI * EARTH.radiusM)
  expect(big.reachM(1e5)).toBe(0)
  // A faster decay shrinks the reach; options are honoured.
  const steep = impactTsunami({speedMs: 20000, impactorDiameterM: 1000, impactorDensityKgM3: 3000, oceanDepthM: OCEAN_M, gravityMs2: EARTH_G, decay: 1.5})
  expect(steep.reachM(10)).toBeLessThan(t.reachM(10))
  expect(steep.maxRangeM).toBe(Infinity)
})

test('ocean heat: Sleep et al. 1989 scale, photic threshold and rain-out', () => {
  const area = 4 * Math.PI * EARTH.radiusM ** 2 * EARTH.oceanShare
  // The model's heat share 0.5 boils Earth's ocean at about 7 × 10²⁷ J (Sleep et al.: about 5 × 10²⁷ J).
  const whole = SEAWATER_VAPORIZATION_J_KG * SEAWATER_DENSITY_KG_M3 * area * OCEAN_M / .5
  expect(whole).toBeGreaterThan(6.5e27)
  expect(whole).toBeLessThan(7.5e27)
  const at = oceanVaporization({energyJ: whole * 1.0001, oceanAreaM2: area, oceanDepthM: OCEAN_M})
  expect(at.boiled).toBe(true)
  expect(at.vaporKg).toBeCloseTo(SEAWATER_DENSITY_KG_M3 * area * OCEAN_M, -10)
  const photic = oceanVaporization({energyJ: whole * PHOTIC_DEPTH_M / OCEAN_M * 1.001, oceanAreaM2: area, oceanDepthM: OCEAN_M})
  expect(photic.photicBoiled).toBe(true)
  expect(photic.boiled).toBe(false)
  // Rain-out of the whole ocean at the runaway limit against 70 % of the mean sunlight: thousands of years.
  const years = steamRainoutS({vaporKg: at.vaporKg, areaM2: 4 * Math.PI * EARTH.radiusM ** 2, meanInsolationWm2: 1361 / 4}) / YEAR
  expect(years).toBeGreaterThan(1e3)
  expect(years).toBeLessThan(1e4)
})

test('aerosol optics: Pinatubo optical depth, transmission forms, forcing share and soot equivalent', () => {
  const area = 4 * Math.PI * EARTH.radiusM ** 2
  // ~30 Tg sulfate: peak global optical depth near 0.15 (McCormick et al. 1995).
  expect(aerosolOpticalDepth(30e9, area, 'sulfate')).toBeCloseTo(.147, 2)
  expect(aerosolOpticalDepth(30e9, area, 'sulfate', YEAR) / aerosolOpticalDepth(30e9, area, 'sulfate')).toBeCloseTo(Math.exp(-1), 12)
  const t = aerosolTransmission({sulfateKg: 30e9, sootKg: 150e9}, area)
  expect(t.sulfate).toBeCloseTo(1 / (1 + AEROSOL_BACKSCATTER * aerosolOpticalDepth(30e9, area, 'sulfate')), 12)
  expect(t.soot).toBeCloseTo(Math.exp(-aerosolOpticalDepth(150e9, area, 'soot')), 12)
  expect(t.dust).toBe(1)
  expect(t.sunlight).toBeCloseTo(t.sulfate * t.soot, 12)
  // 150 Tg of soot cuts surface sunlight by about three quarters (Robock et al. 2007).
  expect(aerosolTransmission({sootKg: 150e9}, area).sunlight).toBeGreaterThan(.2)
  expect(aerosolTransmission({sootKg: 150e9}, area).sunlight).toBeLessThan(.3)
  const share = aerosolForcingShare({sootKg: 150e9}, area)
  expect(share).toBeCloseTo(1 - IMPACT_AEROSOL_OPTICS.soot.efficacy * (1 - aerosolTransmission({sootKg: 150e9}, area).soot), 12)
  expect(sootEquivalentKg(aerosolTransmission({sootKg: 150e9}, area).sunlight, area)).toBeCloseTo(150e9, -3)
  expect(aerosolTransmission({}, area).sunlight).toBe(1)
  expect(() => aerosolTransmission({sootKg: -1}, area)).toThrow(RangeError)
})

test('impact aerosol sources follow the energy threshold of global spread', () => {
  const MT = 4.184e15
  expect(globalAerosolShare(1e4 * MT)).toBe(0)
  expect(globalAerosolShare(1e6 * MT)).toBeCloseTo(.5, 12)
  expect(globalAerosolShare(1e9 * MT)).toBe(1)
  expect(globalAerosolShare(1e8 * MT, .5)).toBe(.5)
  // Chicxulub-sized: 4 × 10¹⁷ kg excavated gives 2,000 Gt of fine dust (Senel et al. 2023's order).
  const kpg = impactAerosolLoading({energyJ: 1e8 * MT, excavatedKg: 4e17, impactorMassKg: 1e15, impactorSulfur: IMPACTOR_SULFUR.stony, burnedCarbonKg: 2e14, globalFires: true})
  expect(kpg.dustKg).toBeCloseTo(2e15, -6)
  expect(kpg.sootKg).toBeCloseTo(1e13, -3)
  expect(kpg.sulfateKg).toBeCloseTo(.02 * 1e15 * 4, -3)
  const regional = impactAerosolLoading({energyJ: 1e3 * MT, excavatedKg: 1e12, impactorMassKg: 1e12, impactorSulfur: .02, burnedCarbonKg: 1e9})
  expect(regional.dustKg).toBe(0)
  expect(regional.sootKg).toBeCloseTo(.025e9, 3)
})

test('the box climate reproduces the calibration of the Doomsday 0.49 report (§4)', () => {
  const cases = [
    {aerosols: {sulfateKg: 30e9}, global: -.33},
    {aerosols: {sootKg: 150e9}, global: -9.65, land: -16.8, ocean: -7.0},
    {aerosols: {sootKg: 15000e9}, land: -26.8, ocean: -13.1, darkYears: 13.8},
    {aerosols: {dustKg: 2000e12}, global: -15.6},
    {aerosols: {sulfateKg: 400e12}, global: -29.8},
  ]
  for (const c of cases) {
    const out = impactClimate({world: EARTH, aerosols: c.aerosols, years: 100})
    if (c.global !== undefined) expect(out.coolest.global).toBeCloseTo(c.global, 1)
    if (c.land !== undefined) expect(out.coolest.land).toBeCloseTo(c.land, 1)
    if (c.ocean !== undefined) expect(out.coolest.ocean).toBeCloseTo(c.ocean, 1)
    if (c.darkYears !== undefined) expect(out.darkS / YEAR).toBeCloseTo(c.darkYears, 1)
    expect(out.series).toHaveLength(72)
  }
  // Light returns and the climate recovers within the run for Pinatubo.
  const pinatubo = impactClimate({world: EARTH, aerosols: {sulfateKg: 30e9}})
  expect(pinatubo.darkS).toBe(0)
  expect(pinatubo.recoveredS).toBe(0)
  expect(pinatubo.series.at(-1)!.global).toBeGreaterThan(-.01)
})

test('the box climate is at rest without forcing, warms under a positive forcing and is stable at long steps', () => {
  const rest = boxClimate({insolationWm2: 1361, oceanShare: .7})
  expect(rest.series.every(p => p.global === 0 && p.deep === 0)).toBe(true)
  // A constant +3.7 W/m² (a doubling) settles at F/B on land and ocean once the deep ocean has caught up.
  const warm = boxClimate({insolationWm2: 1361, oceanShare: .7, extraForcingWm2: () => 3.7, years: 20000, samples: 40})
  expect(warm.series.at(-1)!.global).toBeCloseTo(3.7 / 2.09, 2)
  expect(warm.series.at(-1)!.deep).toBeCloseTo(3.7 / 2.09, 1)
  // Halving the land heat capacity leaves the equilibrium.
  const soft = boxClimate({insolationWm2: 1361, oceanShare: .7, extraForcingWm2: () => 3.7, years: 20000, samples: 40, parameters: {landHeatCapacity: 5e6}})
  expect(soft.series.at(-1)!.land).toBeCloseTo(warm.series.at(-1)!.land, 6)
  expect(() => boxClimate({insolationWm2: 1361, oceanShare: 2})).toThrow(RangeError)
})

test('CO2 pulse: Joos et al. 2013 response, weathering of the permanent share and logarithmic warming', () => {
  expect(CO2_IMPULSE_RESPONSE.reduce((s, [a]) => s + a, 0)).toBeCloseTo(1, 12)
  expect(co2AirborneFraction(0)).toBeCloseTo(1, 12)
  // After 1,000 years about a fifth stays airborne (their permanent share), then weathering removes it.
  expect(co2AirborneFraction(1000 * YEAR)).toBeGreaterThan(.2)
  expect(co2AirborneFraction(1000 * YEAR)).toBeLessThan(.25)
  expect(co2AirborneFraction(1e6 * YEAR)).toBeLessThan(1e-4)
  expect(co2AirborneFraction(1e6 * YEAR, {weatheringYears: Infinity})).toBeCloseTo(.2173, 4)
  // Doubling the pre-industrial carbon at once: 3 K at t = 0.
  expect(co2WarmingK(5.9e14, 0)).toBeCloseTo(3, 12)
  expect(co2WarmingK(0, 0)).toBe(0)
  const response = co2Response(5.9e14)
  expect(response.series).toHaveLength(61)
  expect(response.peakS).toBe(YEAR)
  expect(response.aboveS).toBeGreaterThan(1e4 * YEAR)
})

test('disruptionOutcome: 1 km on Earth stays partial by default and is cratering with the option', () => {
  const r = 500, m = 3000 * 4 / 3 * Math.PI * r ** 3, v = 20000, normal = v * Math.SQRT1_2
  const plain = disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m, r, v, normal)
  expect(plain.regime).toBe('partial')
  expect(plain.largestFraction).toBeGreaterThan(.999999)
  expect('craterRatio' in plain).toBe(false)
  expect(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m, r, v, normal, {cratering: false})).toEqual(plain)
  const crater = disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m, r, v, normal, {cratering: true})
  expect(crater.regime).toBe('cratering')
  expect({...crater, regime: 'partial', craterRatio: undefined}).toEqual({...plain, craterRatio: undefined})
  // Collins et al. eq. 21 with the bulk densities: a transient crater of about 8.7 km, 0.14 % of Earth's radius.
  const delta = 3000, rho = EARTH_MASS / (4 / 3 * Math.PI * EARTH.radiusM ** 3)
  const D = 1.161 * Math.cbrt(delta / rho) * 1000 ** .78 * v ** .44 * EARTH_G ** -.22 * Math.cbrt(Math.SQRT1_2)
  expect(crater.craterRatio!).toBeCloseTo(D / EARTH.radiusM, 12)
  // Units: the same impact in km, tonnes and km/s gives the same ratio and regime.
  const km = disruptionOutcome(G * 1e-9 * 1e3, EARTH_MASS / 1e3, EARTH.radiusM / 1e3, m / 1e3, r / 1e3, v / 1e3, normal / 1e3, {cratering: true})
  expect(km.regime).toBe('cratering')
  expect(km.craterRatio!).toBeCloseTo(crater.craterRatio!, 9)
  // A Chicxulub impactor is cratering; a Mars-sized one is not.
  const rc = 5000, mc = 2630 * 4 / 3 * Math.PI * rc ** 3
  expect(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, mc, rc, v, v * Math.sin(Math.PI / 3), {cratering: true}).regime).toBe('cratering')
  const mars = disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, 6.4e23, 3.39e6, 12000, 6000, {cratering: true})
  expect(mars.regime).not.toBe('cratering')
  expect(mars.regime).toBe(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, 6.4e23, 3.39e6, 12000, 6000).regime)
  // A stricter ratio turns a 100 km body back to partial; merge and hit-and-run keep their regimes.
  const r100 = 50e3, m100 = 3000 * 4 / 3 * Math.PI * r100 ** 3
  expect(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m100, r100, v, normal, {cratering: true}).regime).toBe('cratering')
  expect(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m100, r100, v, normal, {cratering: .01}).regime).toBe('partial')
  expect(disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m, r, 5000, 5000, {cratering: true}).regime).toBe('merge')
  expect(() => disruptionOutcome(G, EARTH_MASS, EARTH.radiusM, m, r, v, normal, {cratering: -1})).toThrow(RangeError)
})

test('shockPlume range: flat on the Moon, curved on Earth at 20 km/s, escape at 25 km/s; the table is unchanged', () => {
  const impact = {energyJ: 4.2e23, speedMs: 20000, densityKgM3: 2630, gravityMs2: 9.81, fallback: true}
  const plain = shockPlume(impact), ranged = shockPlume({...impact, planetRadiusM: EARTH.radiusM})
  expect(plain.range).toBeUndefined()
  for (const t of [0, 1, 60, 600, 3600, 86400]) expect(ranged.at(t)).toEqual(plain.at(t))
  expect(ranged.maxRadiusM).toBe(plain.maxRadiusM)
  const r = ranged.range!
  // u = 10 km/s: u²/2g is 5.1 × 10⁶ m, 0.80 of Earth's radius; bound, but four Earth radii up on the sphere.
  expect(r.regime).toBe('curved')
  expect(r.heightRatio).toBeCloseTo(1e8 / (2 * 9.81 * EARTH.radiusM), 12)
  expect(r.apexM).toBeCloseTo(EARTH.radiusM * r.heightRatio / (1 - r.heightRatio), 3)
  expect(r.escapeShare).toBe(0)
  // Faster than circular speed (7.9 km/s) and up to u: a small share of the power-law mass.
  expect(r.globalShare).toBeGreaterThan(0)
  expect(r.globalShare).toBeLessThan(.05)
  const fast = shockPlume({...impact, speedMs: 25000, planetRadiusM: EARTH.radiusM}).range!
  expect(fast.regime).toBe('escape')
  expect(fast.apexM).toBe(Infinity)
  expect(fast.escapeShare).toBeGreaterThan(0)
  expect(fast.escapeShare).toBeLessThan(fast.globalShare)
  const moon = shockPlume({energyJ: 1e15, speedMs: 1000, gravityMs2: 1.62, planetRadiusM: 1.7374e6}).range!
  expect(moon.regime).toBe('flat')
  expect(moon.globalShare).toBe(0)
  // Without fallback the plume leaves at u: all or nothing.
  expect(shockPlume({energyJ: 1e20, speedMs: 20000, gravityMs2: 9.81, planetRadiusM: EARTH.radiusM}).range!.globalShare).toBe(1)
  expect(() => shockPlume({energyJ: 1e20, speedMs: 20000, planetRadiusM: EARTH.radiusM})).toThrow(RangeError)
})

test('impactEffects: magnitude always, the water layer and tsunami only with ocean', () => {
  const impactor = {diameterM: 1000, densityKgM3: 3000, speedMs: 20000, angleDeg: 45}
  const land = impactEffects({impactor})
  expect(land.waterLayer).toBeNull()
  expect(land.tsunami).toBeNull()
  expect(land.seismicMagnitude).toBe(impactSeismicMagnitude(land.energyJ))
  const sea = impactEffects({impactor, ocean: {depthM: OCEAN_M}})
  expect(sea.waterLayer!.surfaceSpeedMs).toBe(land.speedMs)
  expect(sea.speedMs).toBe(sea.waterLayer!.floorSpeedMs)
  expect(sea.speedMs).toBeLessThan(land.speedMs / 5)
  expect(sea.crater!.transientDiameterM).toBeLessThan(land.crater!.transientDiameterM)
  expect(sea.energyJ).toBe(land.energyJ)
  expect(sea.blast).toEqual(land.blast)
  expect(sea.tsunami!.reachM(10)).toBeGreaterThan(1e6)
  // An airburst makes no wave and no magnitude.
  const burst = impactEffects({impactor: {diameterM: 50, densityKgM3: 3000, speedMs: 19000, angleDeg: 18}, ocean: {depthM: OCEAN_M}})
  expect(burst.outcome).toBe('airburst')
  expect(burst.tsunami).toBeNull()
  expect(burst.seismicMagnitude).toBeNull()
})

test('the 0.50 entries load without the kernel and ./physics re-exports them', async () => {
  const pkg = await Bun.file(new URL('../../package.json', import.meta.url)).json() as {exports: Record<string, {types: string, import: string}>}
  const entries = [['./physics/impact-ocean', 'impactOcean'], ['./physics/seismic', 'seismic'], ['./physics/aerosols', 'aerosols'], ['./physics/energy-balance', 'energyBalance']]
  for (const [path, file] of entries) {
    expect(pkg.exports[path]?.types).toBe(`./dist/types/physics/${file}.d.ts`)
    const source = await Bun.file(new URL(`../../src/physics/${file}.ts`, import.meta.url)).text()
    for (const [, from] of source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)) expect(['./crater']).toContain(from)
  }
  expect(pkg.exports['./simulation/impact-climate']?.types).toBe('./dist/types/simulation/impactClimate.d.ts')
  expect(physics.impactTsunami).toBe(impactTsunami)
  expect(physics.boxClimate).toBe(boxClimate)
  expect(physics.aerosolTransmission).toBe(aerosolTransmission)
  expect(physics.impactSeismicMagnitude).toBe(impactSeismicMagnitude)
})
