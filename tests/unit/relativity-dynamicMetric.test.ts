import {describe, expect, test} from 'bun:test'
import {
  cartesianKerrSchildMetric,
  createKerrFluidMetricSample,
  spatialDet,
} from '../../src/physics/relativity/kerrFluidMetric'
import {
  evaluateKerrFluid,
  idealGasEos3D,
  KerrFluidWork,
  primitiveToConserved3D,
} from '../../src/physics/relativity/kerrFluidPhysics'
import {kerrRadiationConserved, kerrRadiationFrame} from '../../src/physics/relativity/kerrRadiationFrame'
import {constantOpacityModel} from '../../src/physics/relativity/radM1Source'
import {
  allocateSpacetimeFields,
  createSpacetimeEvolution,
  createSpacetimeGrid,
  evaluateGaugeWaveAt,
  FIELD_K,
  FIELD_W,
  gridCoordX,
  gridCoordY,
  gridCoordZ,
  initBrillLindquist,
  initPerturbedFlatSpace,
  projectKerrFluidRadiationMatter,
} from '../../src/physics/relativity/spacetime'
import {
  bssnPointToPhysicalMetric,
  coupleDynamicFluidRadiation,
  createBssnPhysicalPoint,
  createBssnSliceInterpolator,
  createDynamicGridMapping,
  createDynamicMatterSource,
  createDynamicMetricSample,
  createFlrwDynamicMetric,
  DYNAMIC_METRIC_CAPABILITIES,
  DynamicMetricGrmhd3D,
  DynamicMetricRadGrmhd3D,
  evaluateDynamicKerrRadiation,
  fluidDynamicMetricSource3D,
  fluidIndexToSpacetimeIndex,
  fluidTimeMetricWork3D,
  flrwScaleFactor,
  generateFlrwBssnSlices,
  interpolateBssnMetricAt,
  resampleBssnFieldsToFluidGrid,
  sampleBssnDynamicMetricAtIndex,
  sampleBssnMetricDerivativesAt,
  spacetimeIndexToFluidIndex,
  transformStressEnergyChart,
  valenciaEulerianWork3D,
  verifyExpandingUniverseEvolution,
  wrapStationaryMetric,
  type DynamicMetricProvider,
} from '../../src/physics/relativity/dynamicMetric'

describe('Dynamic Metric GRMHD & M1 Radiation (10 Capabilities)', () => {
  test('1. bssnPointToPhysicalMetric reconstructs physical 3+1 metric, inverse, volume and K_ij', () => {
    expect(DYNAMIC_METRIC_CAPABILITIES.evolvesFluidOnDynamicSlices).toBe(true)
    expect(DYNAMIC_METRIC_CAPABILITIES.evolvesRadiationOnDynamicSlices).toBe(true)
    expect(DYNAMIC_METRIC_CAPABILITIES.supportsSelfConsistentTwoWayBackreaction).toBe(false)

    const grid = createSpacetimeGrid({nx: 8, halfExtent: 4})
    const fields = allocateSpacetimeFields(grid.totalPoints)

    // Gauge wave has nontrivial W, gtilde, K, Atilde, alpha
    const gwSpec = {kind: 'gauge-wave', amplitude: 0.2, wavelength: 8, axis: 'x'} as const
    evaluateGaugeWaveAt(grid, fields, 0.7, gwSpec)

    const pt = createBssnPhysicalPoint()
    const idx = (3 * grid.ny + 2) * grid.nx + 4
    bssnPointToPhysicalMetric(fields, idx, pt)

    const x = gridCoordX(grid, 4) - grid.xMin
    const H = 1 - 0.2 * Math.sin((2 * Math.PI / 8) * (x - 0.7))
    expect(pt.metric.g11).toBeCloseTo(H, 13)
    expect(pt.metric.g22).toBeCloseTo(1, 13)
    expect(pt.metric.g33).toBeCloseTo(1, 13)
    expect(pt.metric.alpha).toBeCloseTo(Math.sqrt(H), 13)
    expect(pt.sqrtGamma).toBeCloseTo(Math.sqrt(H), 13)

    // Verify physical inverse γ^{ik} γ_{kj} = δ^i_j
    expect(pt.invGamma[0]! * pt.metric.g11).toBeCloseTo(1, 14)
    expect(pt.invGamma[3]! * pt.metric.g22).toBeCloseTo(1, 14)
    expect(pt.invGamma[5]! * pt.metric.g33).toBeCloseTo(1, 14)

    // Verify tr(K_ij) = γ^{ij} K_ij === K
    const trK =
      pt.invGamma[0]! * pt.extrinsicCurvature[0]! +
      pt.invGamma[3]! * pt.extrinsicCurvature[3]! +
      pt.invGamma[5]! * pt.extrinsicCurvature[5]! +
      2 * (pt.invGamma[1]! * pt.extrinsicCurvature[1]! + pt.invGamma[2]! * pt.extrinsicCurvature[2]! + pt.invGamma[4]! * pt.extrinsicCurvature[4]!)
    expect(trK).toBeCloseTo(pt.traceK, 13)

    // Brill-Lindquist conformal factor check: γ_ij = ψ^4 δ_ij
    initBrillLindquist(grid, fields, {kind: 'brill-lindquist', punctures: [{mass: 0.5, position: [0, 0, 0]}]})
    const idxBL = (4 * grid.ny + 4) * grid.nx + 5
    bssnPointToPhysicalMetric(fields, idxBL, pt)
    const r = Math.hypot(gridCoordX(grid, 5), gridCoordY(grid, 4), gridCoordZ(grid, 4))
    const psi = 1 + 0.5 * 0.5 / r
    expect(pt.metric.g11).toBeCloseTo(Math.pow(psi, 4), 13)
    expect(pt.sqrtGamma).toBeCloseTo(Math.pow(psi, 6), 12)

    // Invalid W throws DynamicMetricError
    fields[FIELD_W]![0] = 0
    expect(() => bssnPointToPhysicalMetric(fields, 0, pt)).toThrow()
  })

  test('2. sampleBssnMetricDerivativesAt and sampleBssnDynamicMetricAtIndex match analytic gauge-wave derivatives', () => {
    const gwSpec = {kind: 'gauge-wave', amplitude: 0.15, wavelength: 8, axis: 'x'} as const
    const runAt = (nx: number) => {
      const grid = createSpacetimeGrid({nx, halfExtent: 4})
      const fieldsA = allocateSpacetimeFields(grid.totalPoints)
      const fieldsB = allocateSpacetimeFields(grid.totalPoints)
      const t0 = 0.5, dt = 1e-5
      evaluateGaugeWaveAt(grid, fieldsA, t0, gwSpec)
      evaluateGaugeWaveAt(grid, fieldsB, t0 + dt, gwSpec)

      const i = Math.floor(nx / 3), j = 2, k = 3
      const s = sampleBssnMetricDerivativesAt(grid, fieldsA, i, j, k, {
        order: 4,
        boundary: 'periodic',
        gauge: {slicing: 'harmonic', shift: 'zero'},
      })
      const x = gridCoordX(grid, i) - grid.xMin
      const kWave = 2 * Math.PI / 8
      const phase = kWave * (x - t0)
      const H = 1 - 0.15 * Math.sin(phase)
      const dHx = -0.15 * kWave * Math.cos(phase)
      const dHt = -dHx
      const exactDAlphaX = 0.5 * dHx / Math.sqrt(H)
      const exactDtAlpha = 0.5 * dHt / Math.sqrt(H)

      const errDx = Math.abs(s.dGamma[0]! - dHx)
      const errDa = Math.abs(s.dAlpha[0]! - exactDAlphaX)
      expect(s.dtG11).toBeCloseTo(dHt, 12) // exact kinematic ∂_t γ_xx = -2 α K_xx
      expect(s.dtAlpha).toBeCloseTo(exactDtAlpha, 12)

      // Check two-slice finite-difference metric time derivative
      const sTwo = sampleBssnDynamicMetricAtIndex(grid, fieldsA, fieldsB, dt, i, j, k, {order: 4, boundary: 'periodic'})
      expect(sTwo.dtG11).toBeCloseTo(dHt, 6)
      expect(sTwo.dtAlpha).toBeCloseTo(exactDtAlpha, 6)
      return {errDx, errDa}
    }

    const coarse = runAt(16)
    const fine = runAt(32)
    expect(coarse.errDx / fine.errDx).toBeGreaterThan(14) // 4th-order O(dx^4)
    expect(coarse.errDa / fine.errDa).toBeGreaterThan(14)

    // Non-periodic Sommerfeld boundary points must not read out of bounds
    const nbGrid = createSpacetimeGrid({nx: 8, halfExtent: 4})
    const nbFields = allocateSpacetimeFields(nbGrid.totalPoints)
    initPerturbedFlatSpace(nbGrid, nbFields, {kind: 'perturbed-flat', amplitude: 0.05})
    const corner = sampleBssnMetricDerivativesAt(nbGrid, nbFields, 0, 0, 7, {order: 4, boundary: 'sommerfeld'})
    expect(Number.isFinite(corner.dGamma[0]!)).toBe(true)
    expect(Number.isFinite(corner.dtG11)).toBe(true)
  })

  test('3. coordinate/index mapping, resampling, and chart Jacobian pullback conserve tensor invariants', () => {
    const stGrid = createSpacetimeGrid({nx: 8, ny: 10, nz: 12, halfExtent: 3})
    const fluidCells: [number, number, number] = [8, 10, 12]
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 10; j++) {
        for (let k = 0; k < 12; k++) {
          const stIdx = fluidIndexToSpacetimeIndex(fluidCells, i, j, k, stGrid)
          const flIdx = spacetimeIndexToFluidIndex(stGrid, stIdx, fluidCells, 2)
          const expected = ((i + 2) * (10 + 4) + (j + 2)) * (12 + 4) + (k + 2)
          expect(flIdx).toBe(expected)
        }
      }
    }

    const domain = {
      x1: [stGrid.xMin, stGrid.xMax] as [number, number],
      x2: [stGrid.yMin, stGrid.yMax] as [number, number],
      x3: [stGrid.zMin, stGrid.zMax] as [number, number],
    }
    const exactMap = createDynamicGridMapping(stGrid, domain, fluidCells)
    expect(exactMap.exactMatch).toBe(true)
    expect(exactMap.fluidToSpacetimeIndex[0]).toBe(0)

    const fields = allocateSpacetimeFields(stGrid.totalPoints)
    initPerturbedFlatSpace(stGrid, fields, {kind: 'perturbed-flat', amplitude: 0.02})
    const resampled = resampleBssnFieldsToFluidGrid(stGrid, fields, {x1: [-1.5, 1.5], x2: [-1.5, 1.5], x3: [-1.5, 1.5]}, [6, 6, 6])
    expect(resampled.mapping.exactMatch).toBe(false)
    expect(resampled.metrics.length).toBe(216)
    expect(resampled.metrics[0]!.g11).toBeGreaterThan(0.95)

    // Spherical -> Cartesian chart Jacobian pullback preserves E and |S|^2 = γ^{ab} S_a S_b
    const x = 1.2, y = -0.8, z = 0.6
    const r = Math.hypot(x, y, z), rho = Math.hypot(x, y)
    const J = [
      x / r, y / r, z / r,
      (x * z) / (r * r * rho), (y * z) / (r * r * rho), -rho / (r * r),
      -y / (rho * rho), x / (rho * rho), 0,
    ]
    const sSph = {
      energy: 2.5,
      momentum: [0.4, -0.2, 0.3] as const,
      stress: [1.1, 0.1, -0.05, 0.8, 0.02, 0.6] as const,
    }
    const sCart = transformStressEnergyChart(sSph, J)
    expect(sCart.energy).toBe(2.5)
    // In flat space, γ^{ab}_sph = diag(1, 1/r^2, 1/(r^2 sin^2 θ)) = diag(1, 1/r^2, 1/ρ^2)
    const normSph = sSph.momentum[0] ** 2 + sSph.momentum[1] ** 2 / (r * r) + sSph.momentum[2] ** 2 / (rho * rho)
    const normCart = sCart.momentum[0] ** 2 + sCart.momentum[1] ** 2 + sCart.momentum[2] ** 2
    expect(normCart).toBeCloseTo(normSph, 13)
  })

  test('4. spatial and temporal BSSN slice interpolation achieves 4th-order Hermite accuracy', () => {
    const grid = createSpacetimeGrid({nx: 12, halfExtent: 4})
    const flrwSpec = {kind: 'dust', hubble0: 0.25} as const
    const slicesCoarse = generateFlrwBssnSlices(grid, flrwSpec, [0, 0.4, 0.8])
    const slicesFine = generateFlrwBssnSlices(grid, flrwSpec, [0, 0.2, 0.4, 0.6, 0.8])

    const interpCoarse = createBssnSliceInterpolator(grid, slicesCoarse, {boundary: 'periodic', gauge: {slicing: 'static', shift: 'zero'}, temporalMode: 'hermite'})
    const interpFine = createBssnSliceInterpolator(grid, slicesFine, {boundary: 'periodic', gauge: {slicing: 'static', shift: 'zero'}, temporalMode: 'hermite'})
    const interpLinear = createBssnSliceInterpolator(grid, slicesFine, {boundary: 'periodic', gauge: {slicing: 'static', shift: 'zero'}, temporalMode: 'linear'})

    const tProbe = 0.27
    const exact = flrwScaleFactor(flrwSpec, tProbe)
    const exactG11 = exact.a * exact.a
    const exactDtG11 = 2 * exact.a * exact.adot

    const sCoarse = interpCoarse.sampleAt(tProbe, 0.5, -1.2, 2.3, createDynamicMetricSample())
    const sFine = interpFine.sampleAt(tProbe, 0.5, -1.2, 2.3, createDynamicMetricSample())
    const sLin = interpLinear.sampleAt(tProbe, 0.5, -1.2, 2.3, createDynamicMetricSample())

    const errCoarse = Math.abs(sCoarse.g11 - exactG11)
    const errFine = Math.abs(sFine.g11 - exactG11)
    expect(errFine).toBeLessThan(1e-7)
    expect(errCoarse / errFine).toBeGreaterThan(12) // Hermite O(dt^4)
    expect(errFine).toBeLessThan(Math.abs(sLin.g11 - exactG11))
    expect(Math.abs(sFine.dtG11 - exactDtG11)).toBeLessThan(1e-5)

    // Spatial periodic interpolation check on gauge-wave at staggered boundary face x = xMin
    const gwGrid = createSpacetimeGrid({nx: 16, halfExtent: 4})
    const gwFields = allocateSpacetimeFields(gwGrid.totalPoints)
    evaluateGaugeWaveAt(gwGrid, gwFields, 0.3, {kind: 'gauge-wave', amplitude: 0.1, wavelength: 8, axis: 'x'})
    const sFace = interpolateBssnMetricAt(gwGrid, gwFields, gwGrid.xMin, 0.1, -0.2, {boundary: 'periodic'})
    const Hface = 1 - 0.1 * Math.sin((2 * Math.PI / 8) * (0 - 0.3))
    expect(Math.abs(sFace.g11 - Hface)).toBeLessThan(2e-3)

    expect(() => interpFine.sampleAt(1.5, 0, 0, 0, createDynamicMetricSample())).toThrow()
  })

  test('5. time-dependent metric work matches 3+1 Eulerian and Valencia forms and conserves dynamic ODEs', () => {
    const g = createDynamicMetricSample()
    const kerr = cartesianKerrSchildMetric(1, 0.7).sample(3.5, 1.2, -0.8, createKerrFluidMetricSample())
    g.alpha = kerr.alpha; g.beta1 = kerr.beta1; g.beta2 = kerr.beta2; g.beta3 = kerr.beta3
    g.g11 = kerr.g11; g.g12 = kerr.g12; g.g13 = kerr.g13; g.g22 = kerr.g22; g.g23 = kerr.g23; g.g33 = kerr.g33
    g.dAlpha.set(kerr.dAlpha); g.dBeta.set(kerr.dBeta); g.dGamma.set(kerr.dGamma)
    g.dtAlpha = -0.07; g.dtBeta1 = 0.03; g.dtBeta2 = -0.02; g.dtBeta3 = 0.04
    g.dtG11 = 0.12; g.dtG12 = -0.05; g.dtG13 = 0.03; g.dtG22 = 0.09; g.dtG23 = -0.04; g.dtG33 = 0.07

    const eos = idealGasEos3D(4 / 3)
    const prim = {rho: 1.4, p: 0.35, v1: 0.2, v2: -0.15, v3: 0.1, b1: 0.3, b2: -0.2, b3: 0.15}
    const w = new KerrFluidWork()
    expect(evaluateKerrFluid(prim, g, eos, w)).toBe(true)

    const work4D = fluidTimeMetricWork3D(w, g)
    const val = valenciaEulerianWork3D(w, g)
    expect(work4D).toBeCloseTo(val.killingWork, 14)

    const src = fluidDynamicMetricSource3D(prim, g, eos)
    expect(src.e).toBeCloseTo(work4D, 14)

    // Stationary limit check: zero time derivatives => zero Killing metric work
    const gStat = wrapStationaryMetric(cartesianKerrSchildMetric(1, 0.7)).sampleAt(0, 3.5, 1.2, -0.8, createDynamicMetricSample())
    expect(fluidTimeMetricWork3D(w, gStat)).toBe(0)

    // Direct 4D identity check on homogeneous time-varying (α(t), β(t), γ(t)):
    // d/dt (√γ e) = √γ (-α/2 T^{μν} ∂_t g_{μν})
    const metricAtT = (t: number) => {
      const m = createDynamicMetricSample()
      m.alpha = 1 + 0.1 * t; m.dtAlpha = 0.1
      m.beta1 = 0.05 * t; m.dtBeta1 = 0.05
      m.beta2 = -0.03 * t; m.dtBeta2 = -0.03
      m.g11 = Math.exp(0.2 * t); m.dtG11 = 0.2 * m.g11
      m.g22 = Math.exp(0.1 * t); m.dtG22 = 0.1 * m.g22
      m.g33 = Math.exp(-0.05 * t); m.dtG33 = -0.05 * m.g33
      m.g12 = 0.04 * t; m.dtG12 = 0.04
      return m
    }
    const sim = new DynamicMetricGrmhd3D({
      metric: {name: 'time-varying-homogeneous', sampleAt: (t, _x, _y, _z, out) => Object.assign(out, metricAtT(t))},
      eos,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [4, 4, 4],
      boundary: {
        x1: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
        x2: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
        x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
      },
      integrator: 'rk3',
    })
    sim.initialize(() => ({rho: 1, p: 0.3, v1: 0.1, v2: -0.05, v3: 0.08, b1: 0.1, b2: 0.05, b3: -0.04}))
    sim.advanceTo(0.4)
    const diag = sim.diagnostics()
    expect(Math.abs(diag.budgetResidual[4]!)).toBeLessThan(1e-12)
    expect(Math.abs(diag.metricWorkEnergy)).toBeGreaterThan(1e-3)
  })

  test('6. evaluateDynamicKerrRadiation computes M1 radiation metric work -H E and beam redshift', () => {
    const flrw = createFlrwDynamicMetric({kind: 'radiation', hubble0: 0.3})
    const g = flrw.sampleAt(0, 0, 0, 0, createDynamicMetricSample())

    // Isotropic radiation: s_{eK,metric} = -H * E
    const iso = evaluateDynamicKerrRadiation({eK: 2.4, fx: 0, fy: 0, fz: 0}, g)
    expect(iso.source.eK).toBeCloseTo(-0.3 * 2.4, 14)
    expect(iso.source.fx).toBe(0)

    // Streaming beam along +x: P^{xx} = E, s_{eK,metric} = -H * E
    const beam = evaluateDynamicKerrRadiation({eK: 2.0, fx: 2.0, fy: 0, fz: 0}, g)
    expect(beam.source.eK).toBeCloseTo(-0.3 * 2.0, 14)

    // General off-diagonal metric with nonzero ∂_t α and ∂_t β: check E ∂_t α - F_i ∂_t β^i
    g.alpha = 1.2; g.dtAlpha = 0.25
    g.beta1 = 0.1; g.dtBeta1 = -0.15
    g.dtG11 = 0; g.dtG22 = 0; g.dtG33 = 0
    const rad = kerrRadiationConserved({E: 3.0, fx: 1.5, fy: 0, fz: 0}, g)
    const ev = evaluateDynamicKerrRadiation(rad, g)
    expect(ev.source.eK).toBeCloseTo(3.0 * 0.25 - rad.fx * (-0.15), 14)
  })

  test('7. coupleDynamicFluidRadiation and createDynamicMatterSource conserve energy/momentum and match BSSN constraints', () => {
    const eos = idealGasEos3D(4 / 3)
    const thermal = constantOpacityModel({kappaA: 50, kappaS: 10, radiationConstant: 1})
    const g = createDynamicMetricSample()
    const kerr = cartesianKerrSchildMetric(1, 0.6).sample(3.2, 1.5, -0.4, createKerrFluidMetricSample())
    g.alpha = kerr.alpha; g.beta1 = kerr.beta1; g.beta2 = kerr.beta2; g.beta3 = kerr.beta3
    g.g11 = kerr.g11; g.g12 = kerr.g12; g.g13 = kerr.g13; g.g22 = kerr.g22; g.g23 = kerr.g23; g.g33 = kerr.g33
    g.dAlpha.set(kerr.dAlpha); g.dBeta.set(kerr.dBeta); g.dGamma.set(kerr.dGamma)
    g.dtG11 = 0.05; g.dtAlpha = -0.02

    const fluidPrim = {rho: 1.2, p: 0.4, v1: 0.15, v2: -0.1, v3: 0.05, b1: 0.1, b2: -0.05, b3: 0.08}
    const matter = primitiveToConserved3D(fluidPrim, g, eos)
    const radiation = kerrRadiationConserved({E: 2.0, fx: 0.4, fy: -0.2, fz: 0.1}, g)

    const coupled = coupleDynamicFluidRadiation(matter, radiation, g, eos, thermal, 0.2)
    expect(coupled.totalEnergyError).toBeLessThan(1e-13)
    expect(coupled.totalMomentumError).toBeLessThan(1e-13)
    expect(coupled.matterProjection.energy).toBeGreaterThan(0)

    // Verify createDynamicMatterSource inside SpacetimeEvolution3D matches Hamiltonian & Momentum constraints
    const fluidState = {rho: 0.01, p: 0.002, v1: 0.1, v2: -0.05, v3: 0.02, b1: 0.005, b2: 0, b3: 0}
    const radState = {E: 0.004, fx: 0.001, fy: -0.0005, fz: 0}
    const matterSource = createDynamicMatterSource({
      eos,
      sampleState: () => ({fluid: fluidState, radiation: radState}),
    })
    const st = createSpacetimeEvolution({
      grid: {nx: 8, halfExtent: 3},
      boundary: 'periodic',
      initialData: {kind: 'minkowski'},
      matterSource,
    })
    const expectedProj = projectKerrFluidRadiationMatter({
      metric: createKerrFluidMetricSample(),
      fluid: fluidState,
      eos,
      radiation: radState,
    })
    const diag = st.diagnostics()
    expect(diag.hamiltonianL2).toBeCloseTo(16 * Math.PI * expectedProj.energy, 13)
    expect(diag.momentumL2).toBeCloseTo(8 * Math.PI * Math.hypot(...expectedProj.momentum), 13)
  })

  test('8. DynamicMetricGrmhd3D evolves conservatively on BSSN perturbed slices and gauge-wave slices', () => {
    // 8a. Live BSSN 3D perturbed-flat evolution with 1+log + Gamma-driver -> DynamicMetricGrmhd3D
    const st = createSpacetimeEvolution({
      grid: {nx: 8, halfExtent: 3},
      boundary: 'periodic',
      initialData: {
        kind: 'perturbed-flat',
        profile: 'periodic-mode',
        amplitude: 0.02,
        lapseAmplitude: 0.01,
        waveNumbers: [1, 1, 0],
      },
    })
    const slices = [{time: st.time, fields: st.snapshotFields()}]
    for (let n = 0; n < 4; n++) {
      st.step(0.05)
      slices.push({time: st.time, fields: st.snapshotFields()})
    }
    const bssnProvider = createBssnSliceInterpolator(st.grid, slices, {
      order: st.order,
      boundary: 'periodic',
      gauge: st.gauge,
      temporalMode: 'hermite',
    })
    const eos = idealGasEos3D(5 / 3)
    const periodic = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
    const sim = new DynamicMetricGrmhd3D({
      metric: bssnProvider,
      eos,
      domain: {x1: [-3, 3], x2: [-3, 3], x3: [-3, 3]},
      cells: [6, 6, 6],
      boundary: {x1: periodic, x2: periodic, x3: periodic},
      divergenceControl: 'uct',
      integrator: 'rk3',
    })
    sim.initializeWithVectorPotential(
      (x, y) => ({
        rho: 1.0 + 0.05 * Math.sin((Math.PI / 3) * x),
        p: 0.25 + 0.02 * Math.cos((Math.PI / 3) * y),
        v1: 0.04 * Math.sin((Math.PI / 3) * y),
        v2: -0.03 * Math.cos((Math.PI / 3) * x),
        v3: 0.01,
      }),
      (x, y) => [0, 0, 0.05 * Math.cos((Math.PI / 3) * x) * Math.cos((Math.PI / 3) * y)],
    )
    sim.advanceTo(0.2)
    const d = sim.diagnostics()
    expect(d.maxDivergenceB).toBeLessThan(1e-13)
    for (const r of d.budgetResidual) {
      expect(Math.abs(r)).toBeLessThan(1e-11)
    }

    // Atomic rollback on CFL violation
    const timeBefore = sim.time
    const stepsBefore = sim.steps
    expect(() => sim.step(10)).toThrow()
    expect(sim.time).toBe(timeBefore)
    expect(sim.steps).toBe(stepsBefore)

    // 8b. Analytic inhomogeneous nonlinear gauge-wave dynamic slice
    const gwProvider: DynamicMetricProvider = {
      name: 'analytic-gauge-wave',
      sampleAt(t, x, _y, _z, out) {
        const k = (2 * Math.PI) / 4
        const phase = k * (x - t)
        const H = 1 - 0.1 * Math.sin(phase)
        const dHx = -0.1 * k * Math.cos(phase)
        const dHt = -dHx
        out.alpha = Math.sqrt(H)
        out.beta1 = 0; out.beta2 = 0; out.beta3 = 0
        out.g11 = H; out.g12 = 0; out.g13 = 0
        out.g22 = 1; out.g23 = 0; out.g33 = 1
        out.dAlpha.set([0.5 * dHx / out.alpha, 0, 0])
        out.dBeta.fill(0)
        out.dGamma.fill(0)
        out.dGamma[0] = dHx
        out.dtAlpha = 0.5 * dHt / out.alpha
        out.dtBeta1 = 0; out.dtBeta2 = 0; out.dtBeta3 = 0
        out.dtG11 = dHt; out.dtG12 = 0; out.dtG13 = 0; out.dtG22 = 0; out.dtG23 = 0; out.dtG33 = 0
        return out
      },
    }
    const gwSim = new DynamicMetricGrmhd3D({
      metric: gwProvider,
      eos,
      domain: {x1: [0, 4], x2: [0, 4], x3: [0, 4]},
      cells: [8, 4, 4],
      boundary: {x1: periodic, x2: periodic, x3: periodic},
    })
    gwSim.initializeWithVectorPotential(
      () => ({rho: 1, p: 0.2, v1: 0, v2: 0, v3: 0}),
      (_x, y) => [0, 0, 0.05 * y],
    )
    gwSim.advanceTo(0.4)
    const gwDiag = gwSim.diagnostics()
    expect(gwDiag.maxDivergenceB).toBeLessThan(1e-13)
    for (const r of gwDiag.budgetResidual) {
      expect(Math.abs(r)).toBeLessThan(1e-11)
    }
  })

  test('9. DynamicMetricRadGrmhd3D evolves coupled fluid+radiation conservatively on dynamic slices', () => {
    const flrw = createFlrwDynamicMetric({kind: 'radiation', hubble0: 0.2})
    const eos = idealGasEos3D(4 / 3)
    const periodic = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
    const fluid = new DynamicMetricGrmhd3D({
      metric: flrw,
      eos,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [4, 4, 4],
      boundary: {x1: periodic, x2: periodic, x3: periodic},
      integrator: 'rk3',
    })
    fluid.initialize((x) => ({
      rho: 1 + 0.05 * Math.sin(2 * Math.PI * x),
      p: 0.3,
      v1: 0.05 * Math.cos(2 * Math.PI * x),
      v2: 0,
      v3: 0,
      b1: 0.04,
      b2: 0.02,
      b3: 0,
    }))
    const thermal = constantOpacityModel({kappaA: 5, kappaS: 2, radiationConstant: 1})
    const coupled = new DynamicMetricRadGrmhd3D(
      fluid,
      thermal,
      (x) => ({E: 0.5 + 0.05 * Math.cos(2 * Math.PI * x), fx: 0.05, fy: 0, fz: 0}),
      [true, true, true],
    )
    coupled.advanceTo(0.4)
    const joint = coupled.jointEnergyBudget()
    expect(Math.abs(joint.exchangeMismatch)).toBeLessThan(1e-13)
    expect(Math.abs(joint.fluidResidual)).toBeLessThan(1e-11)
    expect(Math.abs(joint.radiationResidual)).toBeLessThan(1e-12)
    expect(joint.totalMetricWork).toBeLessThan(0) // expanding universe performs negative work on pressure + radiation

    // Relativistic nearly-streaming beam redshift check in expanding FLRW: |F|/E is preserved and E ∝ a^-4
    const beamFluid = new DynamicMetricGrmhd3D({
      metric: flrw,
      eos,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [4, 4, 4],
      boundary: {x1: periodic, x2: periodic, x3: periodic},
      integrator: 'rk3',
    })
    beamFluid.initialize(() => ({rho: 1, p: 0.1, v1: 0, v2: 0, v3: 0}))
    const zeroOp = constantOpacityModel({kappaA: 0, kappaS: 0, radiationConstant: 1})
    const beamRun = new DynamicMetricRadGrmhd3D(
      beamFluid,
      zeroOp,
      () => ({E: 1.0, fx: 0.99, fy: 0, fz: 0}),
      [true, true, true],
      {},
      {integrator: 'rk3'},
    )
    const dt = 0.02
    for (let s = 0; s < 25; s++) beamRun.step(dt)
    const aEnd = flrwScaleFactor({kind: 'radiation', hubble0: 0.2}, beamFluid.time).a
    const rEnd = beamRun.radiation(0, 0, 0)
    expect(rEnd.eK).toBeCloseTo(Math.pow(aEnd, -4), 6)
    const gEnd = beamFluid.metricAt(0, 0, 0)
    const [fHatX] = kerrRadiationFrame(gEnd).toLocalCovector(rEnd.fx, rEnd.fy, rEnd.fz)
    expect(fHatX / rEnd.eK).toBeCloseTo(0.99, 8)
  })

  test('10. analytic expanding-universe checks match dust, radiation, de Sitter and live BSSN FLRW', () => {
    // 10a. Analytic dust FLRW (a ∝ (1 + 3/2 H0 t)^{2/3}) with magnetic field and radiation
    const dustRes = verifyExpandingUniverseEvolution({
      expansion: {kind: 'dust', hubble0: 0.2},
      tEnd: 1.0,
      steps: 40,
      gamma: 5 / 3,
      radiationEnergy0: 0.4,
    })
    expect(dustRes.densityRelativeError).toBeLessThan(1e-13)
    expect(dustRes.pressureRelativeError).toBeLessThan(1e-7)
    expect(dustRes.b2RelativeError).toBeLessThan(1e-13)
    expect(dustRes.radiationRelativeError).toBeLessThan(1e-7)
    expect(dustRes.fluidEnergyBudgetResidual).toBeLessThan(1e-12)
    expect(dustRes.radiationBudgetResidual).toBeLessThan(1e-12)

    // 10b. Analytic de Sitter FLRW (a = e^{H0 t})
    const dsRes = verifyExpandingUniverseEvolution({
      expansion: {kind: 'de-sitter', hubble0: 0.35},
      tEnd: 0.8,
      steps: 40,
      gamma: 4 / 3,
      radiationEnergy0: 0.6,
    })
    expect(dsRes.densityRelativeError).toBeLessThan(1e-13)
    expect(dsRes.pressureRelativeError).toBeLessThan(1e-7)
    expect(dsRes.b2RelativeError).toBeLessThan(1e-13)
    expect(dsRes.radiationRelativeError).toBeLessThan(1e-7)

    // 10c. Interpolated BSSN-W slices check
    const bssnGrid = createSpacetimeGrid({nx: 8, halfExtent: 4})
    const bssnRes = verifyExpandingUniverseEvolution({
      expansion: {kind: 'radiation', hubble0: 0.25},
      tEnd: 0.8,
      steps: 32,
      gamma: 4 / 3,
      radiationEnergy0: 0.5,
      useBssnSlices: true,
      bssnSliceCount: 9,
      bssnGrid,
    })
    expect(bssnRes.densityRelativeError).toBeLessThan(1e-6)
    expect(bssnRes.pressureRelativeError).toBeLessThan(1e-5)
    expect(bssnRes.b2RelativeError).toBeLessThan(1e-5)
    expect(bssnRes.radiationRelativeError).toBeLessThan(1e-5)

    // 10d. Live SpacetimeEvolution3D FLRW BSSN slices -> DynamicMetricGrmhd3D
    const H0 = 0.15
    const rhoCrit = (3 * H0 * H0) / (8 * Math.PI)
    const stFlrw = createSpacetimeEvolution({
      grid: {nx: 8, halfExtent: 4},
      initialData: {kind: 'flat-flrw', dust: rhoCrit, radiation: 0},
    })
    const liveSlices = [{time: stFlrw.time, fields: stFlrw.snapshotFields()}]
    for (let n = 0; n < 8; n++) {
      stFlrw.step(0.1)
      liveSlices.push({time: stFlrw.time, fields: stFlrw.snapshotFields()})
    }
    const liveProvider = createBssnSliceInterpolator(stFlrw.grid, liveSlices, {
      boundary: 'periodic',
      gauge: stFlrw.gauge,
      temporalMode: 'hermite',
    })
    const periodic = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
    const liveSim = new DynamicMetricGrmhd3D({
      metric: liveProvider,
      eos: idealGasEos3D(4 / 3),
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [4, 4, 4],
      boundary: {x1: periodic, x2: periodic, x3: periodic},
    })
    liveSim.initialize(() => ({rho: 1.0, p: 0.25, v1: 0, v2: 0, v3: 0, b1: 0.1, b2: 0, b3: 0}))
    liveSim.advanceTo(0.8)
    const aLiveExact = Math.pow(1 + 1.5 * H0 * 0.8, 2 / 3)
    const pLive = liveSim.primitive(0, 0, 0)
    expect(Math.abs(pLive.rho - Math.pow(aLiveExact, -3)) / Math.pow(aLiveExact, -3)).toBeLessThan(1e-6)
    expect(Math.abs(pLive.p - 0.25 * Math.pow(aLiveExact, -4)) / (0.25 * Math.pow(aLiveExact, -4))).toBeLessThan(1e-5)

    // 10e. 3rd-order temporal convergence check (SSP-RK3)
    const coarse = verifyExpandingUniverseEvolution({expansion: {kind: 'dust', hubble0: 0.4}, tEnd: 1.0, steps: 6, gamma: 4 / 3})
    const fine = verifyExpandingUniverseEvolution({expansion: {kind: 'dust', hubble0: 0.4}, tEnd: 1.0, steps: 12, gamma: 4 / 3})
    expect(coarse.pressureRelativeError / fine.pressureRelativeError).toBeGreaterThan(7)
    expect(spatialDet(createDynamicMetricSample())).toBe(1)
  })
})
