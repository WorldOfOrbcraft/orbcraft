import {describe, expect, test} from 'bun:test'
import {exchangeComptonEnergy, thermalComptonize} from '../../src/physics/relativity/compton'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, planckSpecificIntensity} from '../../src/physics/relativity/transfer'
import {
  analyzeStimulatedScattering,
  convertKompaneetsSpectrum,
  evaluateKompaneetsTendency,
  evaluateSpectralBoundary,
  evolveKompaneetsCoupled,
  evolveKompaneetsStiff,
  measureKompaneetsMoments,
  RADIATION_CONSTANT_JM3K4,
  solveBoseEinsteinEquilibrium,
  solveComptonTemperature,
  solveKompaneetsSteadyState,
} from '../../src/physics/relativity/kompaneets'

function makeLogEdges(minHz: number, maxHz: number, bins: number): Float64Array {
  const edges = new Float64Array(bins + 1)
  const ratio = Math.pow(maxHz / minHz, 1 / bins)
  for (let i = 0; i <= bins; i++) {
    edges[i] = minHz * Math.pow(ratio, i)
  }
  return edges
}

function makeXEdges(T: number, xMin: number, xMax: number, bins: number, log = true): Float64Array {
  const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
  if (log) return makeLogEdges(xMin * unit, xMax * unit, bins)
  const edges = new Float64Array(bins + 1)
  const dx = (xMax - xMin) / bins
  for (let i = 0; i <= bins; i++) edges[i] = (xMin + i * dx) * unit
  return edges
}

describe('Kompaneets thermal photon redistribution suite', () => {
  test('1. convertKompaneetsSpectrum round-trips all representations and preserves inputs', () => {
    const T = 5e5
    const edges = makeXEdges(T, 0.05, 20, 64)
    const centers = Float64Array.from({length: 64}, (_, i) => 0.5 * (edges[i]! + edges[i + 1]!))
    const planckI = Float64Array.from(centers, nu => planckSpecificIntensity(nu, T))
    const original = planckI.slice()

    const fromI = convertKompaneetsSpectrum({
      frequencyEdgesHz: edges,
      values: planckI,
      representation: 'intensity',
      electronTemperatureK: T,
    })
    expect(planckI).toEqual(original)

    const fromN = convertKompaneetsSpectrum({
      frequencyEdgesHz: edges,
      values: fromI.occupation,
      representation: 'occupation',
      electronTemperatureK: T,
    })
    const fromU = convertKompaneetsSpectrum({
      frequencyEdgesHz: edges,
      values: fromI.energyDensity,
      representation: 'energyDensity',
    })
    const fromNum = convertKompaneetsSpectrum({
      frequencyEdgesHz: edges,
      values: fromI.numberDensity,
      representation: 'numberDensity',
    })

    for (let i = 0; i < 64; i++) {
      const expectedOcc = 1 / Math.expm1(fromI.dimensionlessX![i]!)
      expect(Math.abs(fromI.occupation[i]! - expectedOcc) / expectedOcc).toBeLessThan(1e-14)
      expect(Math.abs(fromN.intensity[i]! - planckI[i]!) / planckI[i]!).toBeLessThan(1e-14)
      expect(Math.abs(fromU.occupation[i]! - fromI.occupation[i]!) / fromI.occupation[i]!).toBeLessThan(1e-14)
      expect(Math.abs(fromNum.intensity[i]! - planckI[i]!) / planckI[i]!).toBeLessThan(1e-14)
    }

    expect(() =>
      convertKompaneetsSpectrum({frequencyEdgesHz: edges, values: [-1], representation: 'occupation'}),
    ).toThrow(RangeError)
  })

  test('2. measureKompaneetsMoments matches Stefan-Boltzmann blackbody integrals and brightness temperature', () => {
    const T = 3e5
    const edges = makeXEdges(T, 1e-4, 45, 512)
    const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
    const occ = Float64Array.from({length: 512}, (_, i) => {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      return x > 700 ? Math.exp(-x) : 1 / Math.expm1(x)
    })

    const m = measureKompaneetsMoments({
      frequencyEdgesHz: edges,
      occupation: occ,
      electronTemperatureK: T,
    })

    const analyticEnergy = RADIATION_CONSTANT_JM3K4 * T ** 4
    // ζ(3) = 1.2020569031595942; N_γ = 16 π ζ(3) (kT/(hc))^3
    const zeta3 = 1.2020569031595942
    const scale = (BOLTZMANN_CONSTANT_JK * T) / (PLANCK_CONSTANT_JS * 299_792_458)
    const analyticNumber = 16 * Math.PI * zeta3 * scale ** 3

    expect(Math.abs(m.radiationEnergyDensityJm3 - analyticEnergy) / analyticEnergy).toBeLessThan(5e-4)
    expect(Math.abs(m.exactQuarticEnergyDensityJm3 - analyticEnergy) / analyticEnergy).toBeLessThan(5e-4)
    expect(Math.abs(m.photonNumberDensityM3 - analyticNumber) / analyticNumber).toBeLessThan(5e-4)
    expect(Math.abs(m.effectiveTemperatureK - T) / T).toBeLessThan(2e-4)

    // Mean photon energy of a blackbody: (π⁴ / (30 ζ(3))) kT ≈ 2.701178 kT
    const ratio = m.meanPhotonEnergyJ / (BOLTZMANN_CONSTANT_JK * T)
    expect(Math.abs(ratio - Math.PI ** 4 / (30 * zeta3))).toBeLessThan(1e-3)

    // Brightness temperature must equal T identically at every bin
    for (let i = 0; i < 400; i++) {
      expect(Math.abs(m.brightnessTemperatureK[i]! - T) / T).toBeLessThan(1e-13)
    }
  })

  test('3. solveBoseEinsteinEquilibrium recovers μ, condensation threshold, and closed-cell (T_eq, μ_eq)', () => {
    const T = 4e5
    const edges = makeXEdges(T, 0.05, 30, 128)
    const trueMu = 0.85
    const direct = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      chemicalPotential: trueMu,
    })

    const inverted = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      targetPhotonNumberM3: direct.moments.photonNumberDensityM3,
    })
    expect(inverted.condensed).toBe(false)
    expect(Math.abs(inverted.chemicalPotential - trueMu)).toBeLessThan(1e-11)

    // Super-Planckian photon number triggers Bose-Einstein condensation at μ = 0
    const planck = solveBoseEinsteinEquilibrium({frequencyEdgesHz: edges, electronTemperatureK: T, chemicalPotential: 0})
    const superPlanck = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      targetPhotonNumberM3: 1.5 * planck.moments.photonNumberDensityM3,
    })
    expect(superPlanck.condensed).toBe(true)
    expect(superPlanck.chemicalPotential).toBe(0)
    expect(superPlanck.condensateExcessM3 / planck.moments.photonNumberDensityM3).toBeCloseTo(0.5, 11)

    // Closed-cell joint equilibrium (T_eq, μ_eq) conserves both photon number and total energy
    const dilutePulse = Float64Array.from({length: 128}, (_, i) => {
      const x = 0.5 * (edges[i]! + edges[i + 1]!) / ((BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS)
      return 0.02 * Math.exp(-((x - 0.8) ** 2) / 0.06)
    })
    const ne = 1e20
    const joint = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      occupation: dilutePulse,
      electronDensityM3: ne,
      conserveTotalEnergy: true,
    })
    const initMoments = measureKompaneetsMoments({frequencyEdgesHz: edges, occupation: dilutePulse})
    const initTotalEnergy = initMoments.radiationEnergyDensityJm3 + 1.5 * ne * BOLTZMANN_CONSTANT_JK * T
    expect(joint.condensed).toBe(false)
    expect(joint.moments.photonNumberDensityM3 / initMoments.photonNumberDensityM3).toBeCloseTo(1, 11)
    expect(joint.totalEnergyDensityJm3! / initTotalEnergy).toBeCloseTo(1, 11)
    expect(joint.equilibriumTemperatureK).toBeLessThan(T)

    // Dense soft pulse in closed cell condenses excess photons when T_eq drops
    const densePulse = Float64Array.from(dilutePulse, v => v * 15)
    const condensedJoint = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      occupation: densePulse,
      electronDensityM3: ne,
      conserveTotalEnergy: true,
    })
    const denseMoments = measureKompaneetsMoments({frequencyEdgesHz: edges, occupation: densePulse})
    expect(condensedJoint.condensed).toBe(true)
    expect(
      (condensedJoint.moments.photonNumberDensityM3 + condensedJoint.condensateExcessM3) /
        denseMoments.photonNumberDensityM3,
    ).toBeCloseTo(1, 11)
  })

  test('4. solveComptonTemperature finds exact T_C including stimulated scattering', () => {
    const Tr = 2.5e5
    const edges = makeXEdges(Tr, 0.05, 25, 96)
    const planck = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: Tr,
      chemicalPotential: 0,
    })

    const tcPlanck = solveComptonTemperature({
      frequencyEdgesHz: edges,
      occupation: planck.occupation,
      includeStimulated: true,
    })
    // Planck spectrum is only in equilibrium at T_C = T_r when stimulated n² is included;
    // omitting stimulated cooling lowers the required Compton temperature (T_C,lin < T_r).
    expect(Math.abs(tcPlanck.comptonTemperatureK - Tr) / Tr).toBeLessThan(1e-11)
    expect(tcPlanck.linearComptonTemperatureK).toBeLessThan(Tr)
    expect(tcPlanck.stimulatedShiftK).toBeGreaterThan(0)

    // High-occupation non-equilibrium pulse: stimulated cooling raises T_C needed for balance
    const unit = (BOLTZMANN_CONSTANT_JK * Tr) / PLANCK_CONSTANT_JS
    const brightPulse = Float64Array.from({length: 96}, (_, i) => {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      return 6 * Math.exp(-((x - 1.2) ** 2) / 0.25)
    })
    const tcBright = solveComptonTemperature({frequencyEdgesHz: edges, occupation: brightPulse})
    expect(tcBright.stimulatedShiftK).toBeGreaterThan(0)

    const atTc = evaluateKompaneetsTendency({
      frequencyEdgesHz: edges,
      occupation: brightPulse,
      electronTemperatureK: tcBright.comptonTemperatureK,
    })
    const belowTc = evaluateKompaneetsTendency({
      frequencyEdgesHz: edges,
      occupation: brightPulse,
      electronTemperatureK: tcBright.comptonTemperatureK * 0.99,
    })
    const aboveTc = evaluateKompaneetsTendency({
      frequencyEdgesHz: edges,
      occupation: brightPulse,
      electronTemperatureK: tcBright.comptonTemperatureK * 1.01,
    })
    expect(Math.abs(atTc.comptonEnergyExchangeRatePerComptonY)).toBeLessThan(1e-10)
    expect(belowTc.comptonEnergyExchangeRatePerComptonY).toBeLessThan(0)
    expect(aboveTc.comptonEnergyExchangeRatePerComptonY).toBeGreaterThan(0)

    // Constant occupation everywhere cannot reach Compton equilibrium on a finite reflecting grid
    const flat = Float64Array.from({length: 96}, () => 0.5)
    expect(() => solveComptonTemperature({frequencyEdgesHz: edges, occupation: flat})).toThrow(RangeError)
  })

  test('5. evaluateSpectralBoundary enforces equilibrium zero-flux and directional open boundary physics', () => {
    const T = 6e5
    const edges = makeXEdges(T, 0.1, 15, 64)
    const mu = 0.4
    const eq = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      chemicalPotential: mu,
    })

    const lowerEq = evaluateSpectralBoundary({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      side: 'lower',
      boundary: {kind: 'thermalBath', temperatureK: T, chemicalPotential: mu},
      adjacentOccupation: eq.occupation[0]!,
    })
    const upperEq = evaluateSpectralBoundary({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      side: 'upper',
      boundary: {kind: 'thermalBath', temperatureK: T, chemicalPotential: mu},
      adjacentOccupation: eq.occupation[63]!,
    })
    expect(Math.abs(lowerEq.inwardPhotonFluxPerComptonY)).toBeLessThan(1e-13)
    expect(Math.abs(upperEq.inwardPhotonFluxPerComptonY)).toBeLessThan(1e-13)

    // Hotter lower thermal bath injects photons; outflow strictly removes photons
    const hotBath = evaluateSpectralBoundary({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      side: 'lower',
      boundary: {kind: 'thermalBath', temperatureK: 2 * T},
      adjacentOccupation: eq.occupation[0]!,
      electronDensityM3: 1e18,
    })
    expect(hotBath.inwardPhotonFluxPerComptonY).toBeGreaterThan(0)
    expect(hotBath.inwardPhotonFluxM3S!).toBeGreaterThan(0)
    expect(hotBath.inwardEnergyFluxJm3S!).toBeGreaterThan(0)

    const lowerOutflow = evaluateSpectralBoundary({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      side: 'lower',
      boundary: {kind: 'outflow'},
      adjacentOccupation: 1.5,
    })
    const upperOutflow = evaluateSpectralBoundary({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      side: 'upper',
      boundary: {kind: 'outflow'},
      adjacentOccupation: 1.5,
    })
    expect(lowerOutflow.inwardPhotonFluxPerComptonY).toBeLessThan(0)
    expect(upperOutflow.inwardPhotonFluxPerComptonY).toBeLessThan(0)

    // Invalid ghost frequency inside interior throws
    expect(() =>
      evaluateSpectralBoundary({
        frequencyEdgesHz: edges,
        electronTemperatureK: T,
        side: 'lower',
        boundary: {kind: 'outflow', ghostFrequencyHz: edges[10]!},
        adjacentOccupation: 1,
      }),
    ).toThrow(RangeError)
  })

  test('6. evaluateKompaneetsTendency satisfies exact discrete conservation & decomposes linear vs stimulated', () => {
    const T = 5e5
    const edges = makeXEdges(T, 0.05, 15, 80)
    const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
    const occ = Float64Array.from({length: 80}, (_, i) => {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      return 3 * Math.exp(-((x - 1.0) ** 2) / 0.16)
    })

    const tend = evaluateKompaneetsTendency({
      frequencyEdgesHz: edges,
      occupation: occ,
      electronTemperatureK: T,
      boundaries: {lower: {kind: 'outflow'}, upper: {kind: 'reflecting'}},
      sourcePerComptonY: 0.01,
      escapeRatePerComptonY: 0.05,
      electronDensityM3: 1e19,
    })

    for (let i = 0; i < 80; i++) {
      expect(tend.dnDyCompton[i]!).toBeCloseTo(tend.dnDyLinear[i]! + tend.dnDyStimulated[i]!, 13)
    }
    expect(tend.stimulatedComptonEnergyRatePerComptonY).toBeLessThan(0)
    expect(tend.boundaryInwardPhotonRatePerComptonY).toBeLessThan(0)

    // Exact discrete summation-by-parts energy balance identity
    const dxCenter = Float64Array.from({length: 79}, (_, i) => (0.5 * (edges[i + 2]! - edges[i]!)) / unit)
    let interiorCheck = 0
    for (let i = 0; i < 79; i++) interiorCheck -= dxCenter[i]! * tend.faceFluxesPerComptonY[i + 1]!
    expect(tend.comptonEnergyExchangeRatePerComptonY).toBeCloseTo(interiorCheck, 12)
    expect(tend.photonHeatingPowerWm3!).toBeCloseTo(-tend.electronHeatingPowerWm3!, 12)

    // Wien equilibrium has zero linear tendency when includeStimulated=false
    const wien = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      distribution: 'wien',
      chemicalPotential: 1.5,
    })
    const wienTend = evaluateKompaneetsTendency({
      frequencyEdgesHz: edges,
      occupation: wien.occupation,
      electronTemperatureK: T,
      includeStimulated: false,
    })
    expect(wienTend.maxInteriorFluxMagnitude).toBeLessThan(1e-13)
  })

  test('7. analyzeStimulatedScattering quantifies induced heating and brightness regimes', () => {
    const T = 1e5
    const edges = makeXEdges(T, 0.01, 12, 120)
    const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS

    // Bright maser-like low-frequency bump (n >> 1, T_b >> T_e)
    const bright = Float64Array.from({length: 120}, (_, i) => {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      return 200 * Math.exp(-((x - 0.35) ** 2) / 0.02)
    })
    const brightStats = analyzeStimulatedScattering({
      frequencyEdgesHz: edges,
      occupation: bright,
      electronTemperatureK: T,
      electronDensityM3: 1e18,
    })
    expect(brightStats.maxOccupation).toBeGreaterThan(150)
    expect(brightStats.maxBrightnessTemperatureK).toBeGreaterThan(10 * T)
    expect(brightStats.inducedToSpontaneousCoolingRatio).toBeGreaterThan(50)
    expect(brightStats.discreteStimulatedEnergyRatePerComptonY).toBeLessThan(0)
    expect(brightStats.inducedElectronHeatingPowerWm3!).toBeGreaterThan(0)
    expect(brightStats.stimulatedDominanceCrossoverHz).not.toBeNull()
    expect(Number.isFinite(brightStats.minimumInducedCascadeComptonY)).toBe(true)

    // Dilute spectrum (n << 1): spontaneous recoil dominates over stimulated
    const dilute = Float64Array.from(bright, v => v * 1e-6)
    const diluteStats = analyzeStimulatedScattering({
      frequencyEdgesHz: edges,
      occupation: dilute,
      electronTemperatureK: T,
    })
    expect(diluteStats.inducedToSpontaneousCoolingRatio).toBeLessThan(1e-3)
    expect(diluteStats.stimulatedDominanceCrossoverHz).toBeNull()
  })

  test('8. evolveKompaneetsStiff matches compton.ts in non-stiff regime, converges at 2nd order, and solves stiff equilibria', () => {
    const T = 1e6
    const edges = makeXEdges(T, 0.25, 5, 48, false)
    const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
    const init = Float64Array.from({length: 48}, (_, i) => {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      return 0.4 * Math.exp(-((x - 1.5) ** 2) / 0.18)
    })

    // Non-stiff comparison with explicit thermalComptonize in compton.ts
    const refExplicit = thermalComptonize({
      frequencyEdgesHz: edges,
      occupation: init,
      electronTemperatureK: T,
      comptonY: 0.02,
    })
    const fineTrBdf2 = evolveKompaneetsStiff({
      frequencyEdgesHz: edges,
      occupation: init,
      electronTemperatureK: T,
      comptonY: 0.02,
      method: 'tr-bdf2',
      maxStepY: 0.002,
    })
    let maxDiff = 0
    for (let i = 0; i < 48; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(fineTrBdf2.occupation[i]! - refExplicit.occupation[i]!))
    }
    // Difference is dominated by 1st-order explicit Euler's O(Δy) truncation error in compton.ts
    expect(maxDiff).toBeLessThan(2e-4)

    // Verify 2nd-order temporal convergence of TR-BDF2 vs 1st-order Backward Euler
    const exactRef = evolveKompaneetsStiff({
      frequencyEdgesHz: edges,
      occupation: init,
      electronTemperatureK: T,
      comptonY: 0.02,
      method: 'tr-bdf2',
      maxStepY: 1e-4,
    })
    const errFor = (method: 'tr-bdf2' | 'backward-euler', maxStepY: number) => {
      const r = evolveKompaneetsStiff({frequencyEdgesHz: edges, occupation: init, electronTemperatureK: T, comptonY: 0.02, method, maxStepY})
      return Math.max(...Array.from(r.occupation, (v, i) => Math.abs(v - exactRef.occupation[i]!)))
    }
    const trCoarse = errFor('tr-bdf2', 0.01)
    const trFine = errFor('tr-bdf2', 0.0025)
    expect(trFine).toBeLessThan(trCoarse / 10)
    expect(trCoarse).toBeLessThan(errFor('backward-euler', 0.01))

    // Stiff fine-grid long-time evolution where explicit thermalComptonize exhausts step budget
    const stiffEdges = makeXEdges(T, 0.02, 20, 192)
    const stiffInit = Float64Array.from({length: 192}, (_, i) => {
      const x = (0.5 * (stiffEdges[i]! + stiffEdges[i + 1]!)) / unit
      return 0.6 * Math.exp(-((x - 1.2) ** 2) / 0.2)
    })
    expect(() =>
      thermalComptonize({frequencyEdgesHz: stiffEdges, occupation: stiffInit, electronTemperatureK: T, comptonY: 15, maxSteps: 2000}),
    ).toThrow(RangeError)

    const stiffRes = evolveKompaneetsStiff({
      frequencyEdgesHz: stiffEdges,
      occupation: stiffInit,
      electronTemperatureK: T,
      comptonY: 25,
      method: 'tr-bdf2',
      maxStepY: 1.0,
    })
    expect(stiffRes.photonNumberAfter / stiffRes.photonNumberBefore).toBeCloseTo(1, 12)
    expect(Math.abs(stiffRes.photonConservationResidual) / stiffRes.photonNumberBefore).toBeLessThan(1e-11)
    expect(Math.abs(stiffRes.energyConservationResidual) / stiffRes.radiationEnergyAfter).toBeLessThan(1e-11)

    // Long-time stiff evolution must converge to exact Bose-Einstein equilibrium for conserved photon number
    const expectedBE = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: stiffEdges,
      electronTemperatureK: T,
      occupation: stiffInit,
    })
    let eqErr = 0
    for (let i = 0; i < 192; i++) {
      eqErr = Math.max(eqErr, Math.abs(stiffRes.occupation[i]! - expectedBE.occupation[i]!))
    }
    expect(eqErr).toBeLessThan(1e-6)

    // Open thermal-bath boundary injects photons from empty initial state and satisfies exact conservation
    const bathFill = evolveKompaneetsStiff({
      frequencyEdgesHz: stiffEdges,
      occupation: new Float64Array(192),
      electronTemperatureK: T,
      comptonY: 2.0,
      boundaries: {lower: {kind: 'thermalBath', temperatureK: T}},
      maxStepY: 0.25,
    })
    expect(bathFill.photonNumberAfter).toBeGreaterThan(0)
    expect(bathFill.boundaryPhotonInward).toBeGreaterThan(0)
    expect(Math.abs(bathFill.photonConservationResidual) / bathFill.photonNumberAfter).toBeLessThan(1e-13)
    expect(Math.abs(bathFill.energyConservationResidual) / bathFill.radiationEnergyAfter).toBeLessThan(1e-13)

    // Strongly stimulated downward cascade (n >> 1) preserves positivity and shifts peak frequency downward
    const cascadeEdges = makeXEdges(1e5, 0.01, 6, 128)
    const cascadeUnit = (BOLTZMANN_CONSTANT_JK * 1e5) / PLANCK_CONSTANT_JS
    const cascadeInit = Float64Array.from({length: 128}, (_, i) => {
      const x = (0.5 * (cascadeEdges[i]! + cascadeEdges[i + 1]!)) / cascadeUnit
      return 80 * Math.exp(-((x - 1.0) ** 2) / 0.04)
    })
    const beforeMoments = measureKompaneetsMoments({frequencyEdgesHz: cascadeEdges, occupation: cascadeInit})
    const cascadeRes = evolveKompaneetsStiff({
      frequencyEdgesHz: cascadeEdges,
      occupation: cascadeInit,
      electronTemperatureK: 1e5,
      comptonY: 0.05,
      method: 'tr-bdf2',
      relativeTolerance: 1e-3,
      maxStepY: 0.01,
    })
    expect(cascadeRes.accepted).toBeGreaterThan(1)
    expect(cascadeRes.occupation.every(v => v >= 0 && Number.isFinite(v))).toBe(true)
    expect(cascadeRes.photonNumberAfter / cascadeRes.photonNumberBefore).toBeCloseTo(1, 11)
    expect(cascadeRes.momentsAfter.peakFrequencyHz).toBeLessThan(beforeMoments.peakFrequencyHz)
    expect(cascadeRes.radiationEnergyAfter).toBeLessThan(cascadeRes.radiationEnergyBefore)
  })

  test('9. evolveKompaneetsCoupled resolves stiff electron-photon feedback and external heating', () => {
    const edges = makeLogEdges(1e12, 1e16, 96)
    const initIntensity = Float64Array.from({length: 96}, (_, i) =>
      planckSpecificIntensity(0.5 * (edges[i]! + edges[i + 1]!), 2e4),
    )

    // Non-stiff agreement with exchangeComptonEnergy in compton.ts
    const ref = exchangeComptonEnergy({
      frequencyEdgesHz: edges,
      intensity: initIntensity,
      electronTemperatureK: 2e5,
      electronDensityM3: 1e18,
      seconds: 2,
      maxFraction: 0.005,
    })
    const coupled = evolveKompaneetsCoupled({
      frequencyEdgesHz: edges,
      intensity: initIntensity,
      electronTemperatureK: 2e5,
      electronDensityM3: 1e18,
      seconds: 2,
      maxStepSeconds: 0.05,
    })
    expect(Math.abs(coupled.electronTemperatureK - ref.electronTemperatureK) / ref.electronTemperatureK).toBeLessThan(1e-3)
    expect(Math.abs(coupled.energyBalanceResidualJm3) / coupled.radiationEnergyBeforeJm3).toBeLessThan(1e-12)
    expect(Math.abs(coupled.photonBalanceResidualM3) / coupled.photonNumberBeforeM3).toBeLessThan(1e-12)

    // Stiff radiation-dominated long-time relaxation to exact closed-cell joint equilibrium (T_eq, μ_eq)
    const longCoupled = evolveKompaneetsCoupled({
      frequencyEdgesHz: edges,
      intensity: initIntensity,
      electronTemperatureK: 5e5,
      electronDensityM3: 1e16,
      seconds: 1e10,
      maxStepSeconds: 5e8,
    })
    const closedEq = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: edges,
      electronTemperatureK: 5e5,
      intensity: initIntensity,
      electronDensityM3: 1e16,
      conserveTotalEnergy: true,
    })
    expect(
      Math.abs(longCoupled.electronTemperatureK - closedEq.equilibriumTemperatureK) / closedEq.equilibriumTemperatureK,
    ).toBeLessThan(1e-4)
    expect(Math.abs(longCoupled.energyBalanceResidualJm3) / longCoupled.radiationEnergyBeforeJm3).toBeLessThan(1e-12)

    // External electron heating + photon escape preserves exact open-system energy accounting
    const heated = evolveKompaneetsCoupled({
      frequencyEdgesHz: edges,
      intensity: initIntensity,
      electronTemperatureK: 1e5,
      electronDensityM3: 1e18,
      seconds: 10,
      externalElectronHeatingWm3: 1e-2,
      escapeRatePerS: 0.05,
      maxStepSeconds: 0.5,
    })
    expect(heated.externalElectronHeatingJm3).toBeCloseTo(0.1, 12)
    expect(heated.escapeEnergyJm3).toBeGreaterThan(0)
    expect(heated.electronTemperatureK).toBeGreaterThan(1e5)
    expect(Math.abs(heated.energyBalanceResidualJm3) / heated.radiationEnergyBeforeJm3).toBeLessThan(1e-12)
    expect(Math.abs(heated.photonBalanceResidualM3) / heated.photonNumberBeforeM3).toBeLessThan(1e-12)

    // Temperature-dependent thermostat heating callback + prescribed lower photon flux boundary
    const thermostat = evolveKompaneetsCoupled({
      frequencyEdgesHz: edges,
      intensity: initIntensity,
      electronTemperatureK: 1e5,
      electronDensityM3: 1e18,
      seconds: 2,
      boundaries: {lower: {kind: 'flux', photonFluxM3S: -1e18}},
      externalElectronHeatingWm3: (Te) => 1e-6 * (3e5 - Te),
      relativeTemperatureTolerance: 0.05,
    })
    expect(thermostat.boundaryPhotonInwardM3).toBeCloseTo(2e18, -12)
    expect(Math.abs(thermostat.photonBalanceResidualM3) / thermostat.photonNumberAfterM3).toBeLessThan(1e-12)
    expect(Math.abs(thermostat.energyBalanceResidualJm3) / thermostat.radiationEnergyAfterJm3).toBeLessThan(1e-12)
  })

  test('10. solveKompaneetsSteadyState computes Comptonized power-law/Wien steady spectra with open boundaries and escape', () => {
    const T = 5e7
    const edges = makeXEdges(T, 1e-4, 10, 160)
    const unit = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS

    // Soft dilute injection around x ~ 1e-3 (unsaturated Comptonization) with uniform escape γ = 1 / y_esc
    const source = new Float64Array(160)
    for (let i = 0; i < 160; i++) {
      const x = (0.5 * (edges[i]! + edges[i + 1]!)) / unit
      if (x >= 8e-4 && x <= 2e-3) source[i] = 0.05
    }

    const lowY = solveKompaneetsSteadyState({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      sourcePerComptonY: source,
      escapeRatePerComptonY: 2.0, // y_esc = 0.5
    })
    const highY = solveKompaneetsSteadyState({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      sourcePerComptonY: source,
      escapeRatePerComptonY: 0.25, // y_esc = 4.0
    })

    expect(lowY.maxResidual).toBeLessThan(1e-11)
    expect(highY.maxResidual).toBeLessThan(1e-11)
    expect(lowY.comptonAmplificationFactor!).toBeGreaterThan(1)
    expect(highY.comptonAmplificationFactor!).toBeGreaterThan(lowY.comptonAmplificationFactor!)

    // Higher Compton y produces harder high-energy Comptonized spectrum at x ~ 0.5
    const idxHard = 110
    expect(highY.occupation[idxHard]!).toBeGreaterThan(lowY.occupation[idxHard]!)

    // Strongly stimulated steady state (n >> 1) also converges cleanly via Newton/PTC
    const brightSource = Float64Array.from(source, v => v * 1e5)
    const stimSteady = solveKompaneetsSteadyState({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      sourcePerComptonY: brightSource,
      escapeRatePerComptonY: 2.0,
      includeStimulated: true,
    })
    expect(stimSteady.maxResidual).toBeLessThan(1e-10)
    expect(stimSteady.occupation[0]!).toBeGreaterThan(100)

    // Verify steady state agrees with long-time stiff evolution
    const evolved = evolveKompaneetsStiff({
      frequencyEdgesHz: edges,
      occupation: new Float64Array(160),
      electronTemperatureK: T,
      comptonY: 220,
      sourcePerComptonY: source,
      escapeRatePerComptonY: 0.25,
      maxStepY: 4,
    })
    let steadyVsTimeDiff = 0
    for (let i = 0; i < 160; i++) {
      if (highY.occupation[i]! < 1e-9) continue
      steadyVsTimeDiff = Math.max(
        steadyVsTimeDiff,
        Math.abs(evolved.occupation[i]! - highY.occupation[i]!) / highY.occupation[i]!,
      )
    }
    expect(steadyVsTimeDiff).toBeLessThan(1e-5)

    // Open-boundary steady state: lower thermal bath + upper outflow
    const openBnd = solveKompaneetsSteadyState({
      frequencyEdgesHz: edges,
      electronTemperatureK: T,
      boundaries: {
        lower: {kind: 'thermalBath', temperatureK: 1e6},
        upper: {kind: 'outflow'},
      },
    })
    expect(openBnd.maxResidual).toBeLessThan(1e-11)
    expect(openBnd.moments.photonNumberDensityM3).toBeGreaterThan(0)

    // Pure source in closed reflecting domain with zero escape has no steady state
    expect(() =>
      solveKompaneetsSteadyState({
        frequencyEdgesHz: edges,
        electronTemperatureK: T,
        sourcePerComptonY: source,
        escapeRatePerComptonY: 0,
      }),
    ).toThrow(RangeError)
  })
})
