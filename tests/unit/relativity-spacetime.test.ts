import {expect, test} from 'bun:test'
import {
  FIELD_ALPHA,
  FIELD_W,
  SPACETIME_EVOLUTION_CAPABILITIES,
  SPACETIME_FIELD_NAMES,
  SpacetimeError,
  SpacetimeWork,
  allocateSpacetimeFields,
  computePhysicalRicciBssnAt,
  createSpacetimeEvolution,
  createSpacetimeGrid,
  evaluateGaugeWaveAt,
  gridCoordX,
  gridCoordY,
  gridCoordZ,
  runSpacetimeResolutionStudy,
  symmetric3Invert,
  SYM3,
  FIELD_GXX,
} from '../../src/physics/relativity/spacetime'
import {NR_PLAYBACK_CAPABILITIES} from '../../src/physics/relativity/merger'

test('capability declaration is frozen and explicitly distinct from converged NR merger playback', () => {
  expect(Object.isFrozen(SPACETIME_EVOLUTION_CAPABILITIES)).toBe(true)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.evolvesSpacetime).toBe(true)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.vacuumEinstein3D).toBe(true)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.formulation).toBe('bssn-moving-puncture-w')
  expect(SPACETIME_EVOLUTION_CAPABILITIES.gridType).toBe('uniform-3d-cartesian')
  expect(SPACETIME_EVOLUTION_CAPABILITIES.supportsAdaptiveMeshRefinement).toBe(false)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.supportsBowenYorkMomentumOrSpin).toBe(true)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.extractsConvergedMergerWaveforms).toBe(false)
  expect(SPACETIME_EVOLUTION_CAPABILITIES.replacesNrCatalogMerger).toBe(false)

  // Explicit distinction from SXS merger playback
  expect(NR_PLAYBACK_CAPABILITIES.evolvesSpacetime).toBe(false)
  expect(NR_PLAYBACK_CAPABILITIES.replaysRecordedWaveform).toBe(true)

  const sim = createSpacetimeEvolution({
    grid: {nx: 10, halfExtent: 2},
    initialData: {kind: 'minkowski'},
  })
  expect(sim.kind).toBe('direct-numerical-relativity-bssn')
  expect(sim.evolved).toBe(true)
  expect(sim.describe()).toContain('NOT a converged BBH inspiral-merger-ringdown waveform generator')
})

test('BSSN conformal Ricci decomposition matches direct ADM Ricci tensor on a non-conformally-flat 3D metric', () => {
  const evalMetrics = (nx: number) => {
    const grid = createSpacetimeGrid({nx, halfExtent: 1.5})
    const fields = allocateSpacetimeFields(grid.totalPoints)
    const physG = Array.from({length: 6}, () => new Float64Array(grid.totalPoints))
    const inv = new Float64Array(6)

    for (let k = 0; k < nx; k++) {
      const z = gridCoordZ(grid, k)
      for (let j = 0; j < nx; j++) {
        const y = gridCoordY(grid, j)
        for (let i = 0; i < nx; i++) {
          const x = gridCoordX(grid, i)
          const p = (k * nx + j) * nx + i
          const r2 = x * x + y * y + z * z
          const env = Math.exp(-0.5 * r2)
          const W = 1 - 0.15 * env
          const m00 = 1 + 0.12 * env * Math.cos(x)
          const m11 = 1 + 0.08 * env * Math.sin(y)
          const m22 = 1 - 0.06 * env * Math.cos(z)
          const m01 = 0.07 * env * (x + y)
          const m02 = -0.05 * env * (x - z)
          const m12 = 0.06 * env * (y * z)
          const det = symmetric3Invert(m00, m01, m02, m11, m12, m22, inv, 1e-12)
          expect(det).toBeGreaterThan(0.1)
          const s = Math.pow(det, -1 / 3)
          const gt = [m00 * s, m01 * s, m02 * s, m11 * s, m12 * s, m22 * s]
          fields[FIELD_W]![p] = W
          for (let q = 0; q < 6; q++) {
            fields[FIELD_GXX + q]![p] = gt[q]!
            physG[q]![p] = gt[q]! / (W * W)
          }
          fields[FIELD_ALPHA]![p] = 1
        }
      }
    }

    const {dx} = grid
    const invDx = 1 / dx
    const d1 = (arr: Float64Array, s: number, p: number) =>
      (invDx / 12) * (arr[p - 2 * s]! - 8 * arr[p - s]! + 8 * arr[p + s]! - arr[p + 2 * s]!)
    const sx = 1, sy = nx, sz = nx * nx
    const gtInv = Array.from({length: 6}, () => new Float64Array(grid.totalPoints))
    for (let p = 0; p < grid.totalPoints; p++) {
      symmetric3Invert(
        fields[FIELD_GXX]![p]!, fields[FIELD_GXX + 1]![p]!, fields[FIELD_GXX + 2]![p]!,
        fields[FIELD_GXX + 3]![p]!, fields[FIELD_GXX + 4]![p]!, fields[FIELD_GXX + 5]![p]!,
        inv, 1e-12,
      )
      for (let q = 0; q < 6; q++) gtInv[q]![p] = inv[q]!
    }
    for (let k = 2; k < nx - 2; k++) {
      for (let j = 2; j < nx - 2; j++) {
        for (let i = 2; i < nx - 2; i++) {
          const p = (k * nx + j) * nx + i
          for (let c = 0; c < 3; c++) {
            fields[14 + c]![p] = -(
              d1(gtInv[SYM3[c]![0]!]!, sx, p) +
              d1(gtInv[SYM3[c]![1]!]!, sy, p) +
              d1(gtInv[SYM3[c]![2]!]!, sz, p)
            )
          }
        }
      }
    }

    const physInv = Array.from({length: 6}, () => new Float64Array(grid.totalPoints))
    for (let p = 0; p < grid.totalPoints; p++) {
      symmetric3Invert(physG[0]![p]!, physG[1]![p]!, physG[2]![p]!, physG[3]![p]!, physG[4]![p]!, physG[5]![p]!, inv, 1e-12)
      for (let q = 0; q < 6; q++) physInv[q]![p] = inv[q]!
    }
    const admGam = Array.from({length: 27}, () => new Float64Array(grid.totalPoints))
    for (let k = 2; k < nx - 2; k++) {
      for (let j = 2; j < nx - 2; j++) {
        for (let i = 2; i < nx - 2; i++) {
          const p = (k * nx + j) * nx + i
          const dpg = [sx, sy, sz].map(st => physG.map(arr => d1(arr, st, p)))
          for (let c = 0; c < 3; c++) {
            for (let a = 0; a < 3; a++) {
              for (let b = 0; b < 3; b++) {
                let s = 0
                for (let l = 0; l < 3; l++) {
                  const gcl = physInv[SYM3[c]![l]!]![p]!
                  const gl = 0.5 * (dpg[a]![SYM3[b]![l]!]! + dpg[b]![SYM3[a]![l]!]! - dpg[l]![SYM3[a]![b]!]!)
                  s += gcl * gl
                }
                admGam[(c * 3 + a) * 3 + b]![p] = s
              }
            }
          }
        }
      }
    }

    const work = new SpacetimeWork()
    const ci = Math.floor(nx / 2), cj = Math.floor(nx / 2) - 1, ck = Math.floor(nx / 2) + 1
    const p = (ck * nx + cj) * nx + ci
    const bssn = computePhysicalRicciBssnAt(grid, fields, ci, cj, ck, 4, 'sommerfeld', 1e-6, work)

    let maxDiff = 0
    let admR = 0
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        let rAdm = 0
        for (let c = 0; c < 3; c++) {
          const stC = c === 0 ? sx : c === 1 ? sy : sz
          const stB = b === 0 ? sx : b === 1 ? sy : sz
          rAdm += d1(admGam[(c * 3 + a) * 3 + b]!, stC, p) - d1(admGam[(c * 3 + a) * 3 + c]!, stB, p)
          for (let l = 0; l < 3; l++) {
            rAdm +=
              admGam[(c * 3 + c) * 3 + l]![p]! * admGam[(l * 3 + a) * 3 + b]![p]! -
              admGam[(c * 3 + a) * 3 + l]![p]! * admGam[(l * 3 + c) * 3 + b]![p]!
          }
        }
        const sab = SYM3[a]![b]!
        maxDiff = Math.max(maxDiff, Math.abs(bssn.ricciTensor[sab]! - rAdm))
        admR += (a === b ? 1 : 2) * physInv[sab]![p]! * rAdm
      }
    }
    return {maxDiff, scalarDiff: Math.abs(bssn.ricciScalar - admR)}
  }

  const r16 = evalMetrics(16)
  const r32 = evalMetrics(32)
  // 5-point BSSN d2 and 9-point ADM d1(d1) agree and converge at O(dx^4) (~15x per halving)
  expect(r16.maxDiff).toBeLessThan(2.5e-3)
  expect(r32.maxDiff).toBeLessThan(2e-4)
  expect(r32.scalarDiff).toBeLessThan(3e-4)
  expect(r16.maxDiff / r32.maxDiff).toBeGreaterThan(12)
  expect(r16.scalarDiff / r32.scalarDiff).toBeGreaterThan(11)
  const r48 = evalMetrics(48)
  expect(r48.scalarDiff).toBeLessThan(6e-5)
  expect(r32.scalarDiff / r48.scalarDiff).toBeGreaterThan(4)
  expect(r32.maxDiff / r48.maxDiff).toBeGreaterThan(4)
})

test('Minkowski flat space remains stationary to machine roundoff under 1+log and Gamma-driver', () => {
  const sim = createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 3},
    initialData: {kind: 'minkowski'},
    order: 4,
    boundary: 'sommerfeld',
  })
  sim.advanceTo(2.0)
  const d = sim.diagnostics()
  expect(sim.time).toBeCloseTo(2.0, 12)
  expect(d.hamiltonianLinf).toBeLessThan(1e-14)
  expect(d.momentumLinf).toBeLessThan(1e-14)
  expect(d.gammaConstraintL2).toBeLessThan(1e-14)
  expect(d.detGammaErrorLinf).toBeLessThan(1e-14)
  expect(d.traceAErrorLinf).toBeLessThan(1e-14)
  expect(d.minLapse).toBeCloseTo(1, 14)
  expect(d.maxLapse).toBeCloseTo(1, 14)
  expect(d.minW).toBeCloseTo(1, 14)
  expect(d.maxBeta).toBeLessThan(1e-14)
})

test('Apples-with-Apples nonlinear gauge wave achieves 4th-order and 2nd-order convergence on 3D periodic grids', () => {
  const L = 4
  const runWave = (nx: number, order: 2 | 4) => {
    const sim = createSpacetimeEvolution({
      grid: {nx, ny: 8, nz: 8, bounds: {xMin: 0, xMax: L, yMin: 0, yMax: L, zMin: 0, zMax: L}},
      initialData: {kind: 'gauge-wave', amplitude: 0.05, wavelength: L, axis: 'x'},
      order,
      boundary: 'periodic',
      gauge: {slicing: 'harmonic', shift: 'zero'},
      cfl: 0.25,
      koEpsilon: order === 4 ? 0.02 : 0.01,
    })
    sim.advanceTo(1.5)
    const exact = allocateSpacetimeFields(sim.grid.totalPoints)
    evaluateGaugeWaveAt(sim.grid, exact, sim.time, {kind: 'gauge-wave', amplitude: 0.05, wavelength: L, axis: 'x'})
    const alphaNum = sim.field('alpha'), alphaEx = exact[FIELD_ALPHA]!
    const wNum = sim.field('W'), wEx = exact[FIELD_W]!
    let errA = 0, errW = 0
    for (let i = 0; i < alphaNum.length; i++) {
      errA += (alphaNum[i]! - alphaEx[i]!) ** 2
      errW += (wNum[i]! - wEx[i]!) ** 2
    }
    const diag = sim.diagnostics()
    return {
      dx: sim.grid.dx,
      alphaL2: Math.sqrt(errA / alphaNum.length),
      wL2: Math.sqrt(errW / wNum.length),
      hamL2: diag.hamiltonianL2,
      momL2: diag.momentumL2,
    }
  }

  const o4c = runWave(16, 4), o4f = runWave(28, 4)
  const orderAlpha4 = Math.log(o4c.alphaL2 / o4f.alphaL2) / Math.log(o4c.dx / o4f.dx)
  const orderHam4 = Math.log(o4c.hamL2 / o4f.hamL2) / Math.log(o4c.dx / o4f.dx)
  expect(orderAlpha4).toBeGreaterThan(3.5)
  expect(orderHam4).toBeGreaterThan(3.5)
  expect(o4f.alphaL2).toBeLessThan(2e-5)

  const o2c = runWave(16, 2), o2f = runWave(28, 2)
  const orderAlpha2 = Math.log(o2c.alphaL2 / o2f.alphaL2) / Math.log(o2c.dx / o2f.dx)
  expect(orderAlpha2).toBeGreaterThan(1.8)
  expect(orderAlpha2).toBeLessThan(2.3)
})

test('3D periodic 1+log and Gamma-driver evolution achieves ~4th-order constraint convergence with non-zero shift', () => {
  const study = runSpacetimeResolutionStudy({
    resolutions: [10, 15, 20],
    tEnd: 0.8,
    baseGrid: {halfExtent: 4},
    evolution: {
      initialData: {kind: 'perturbed-flat', amplitude: 0, lapseAmplitude: 0.05, profile: 'periodic-mode'},
      order: 4,
      boundary: 'periodic',
      gauge: {slicing: '1+log', shift: 'gamma-driver', eta: 1.0},
    },
  })
  const [n10, n15, n20] = study.entries
  expect(n20!.final.maxBeta).toBeGreaterThan(1e-4)
  expect(n20!.final.maxKAbs).toBeGreaterThan(1e-3)
  expect(n20!.final.hamiltonianL2).toBeLessThan(n15!.final.hamiltonianL2)
  expect(n15!.final.hamiltonianL2).toBeLessThan(n10!.final.hamiltonianL2)
  expect(study.rates[0]!.hamiltonianL2Order).toBeGreaterThan(3.5)
  expect(study.rates[1]!.hamiltonianL2Order).toBeGreaterThan(3.5)
  expect(study.rates[1]!.momentumMaskedL2Order).toBeGreaterThan(3.5)
  expect(study.rates[1]!.gammaConstraintL2Order).toBeGreaterThan(3.5)
})

test('3D flat-space Gaussian gauge pulse stays stable under 1+log, Gamma-driver and Sommerfeld radiative BCs', () => {
  const study = runSpacetimeResolutionStudy({
    resolutions: [16, 24],
    tEnd: 0.8,
    baseGrid: {halfExtent: 5},
    evolution: {
      initialData: {kind: 'perturbed-flat', amplitude: 0, lapseAmplitude: 0.05, profile: 'gaussian', width: 1.0},
      order: 4,
      boundary: 'sommerfeld',
      gauge: {slicing: '1+log', shift: 'gamma-driver', eta: 1.0},
    },
  })
  const c = study.entries[0]!, f = study.entries[1]!
  expect(c.initial.hamiltonianLinf).toBeLessThan(1e-14)
  expect(f.final.maxKAbs).toBeGreaterThan(1e-3)
  expect(f.final.maxBeta).toBeGreaterThan(1e-4)
  expect(f.final.hamiltonianL2).toBeLessThan(c.final.hamiltonianL2)
  expect(f.final.hamiltonianL2).toBeLessThan(1e-3)
  expect(f.final.momentumL2).toBeLessThan(1e-3)
  expect(f.final.detGammaErrorLinf).toBeLessThan(1e-13)
  expect(f.final.traceAErrorLinf).toBeLessThan(1e-13)
  expect(study.rates[0]!.hamiltonianL2Order).toBeGreaterThan(3.0)
  expect(study.rates[0]!.momentumMaskedL2Order).toBeGreaterThan(2.5)
})

test('strong-field single Schwarzschild puncture collapses unit lapse smoothly and converges outside puncture mask', () => {
  const study = runSpacetimeResolutionStudy({
    resolutions: [16, 24],
    tEnd: 2.2,
    baseGrid: {halfExtent: 4.5},
    evolution: {
      initialData: {
        kind: 'brill-lindquist',
        punctures: [{mass: 1.0, position: [0, 0, 0]}],
        lapse: 'unit',
      },
      order: 4,
      boundary: 'sommerfeld',
      gauge: {slicing: '1+log', shift: 'gamma-driver', eta: 1.0},
      punctureMaskRadius: 1.35,
      diagnosticMargin: 2.0,
    },
  })

  const [coarse, fine] = study.entries
  expect(coarse!.initial.momentumLinf).toBe(0)
  expect(fine!.initial.hamiltonianMaskedL2).toBeLessThan(coarse!.initial.hamiltonianMaskedL2)
  // 1+log slicing collapses lapse near the puncture from 1.0 downward
  expect(fine!.final.minLapse).toBeLessThan(0.9)
  expect(fine!.final.minLapse).toBeGreaterThan(0)
  // Gamma-driver shift activates cleanly
  expect(fine!.final.maxBeta).toBeGreaterThan(0.01)
  // Constraints in fixed physical interior outside puncture mask converge with resolution
  expect(fine!.final.hamiltonianMaskedL2).toBeLessThan(coarse!.final.hamiltonianMaskedL2)
  expect(fine!.final.momentumMaskedL2).toBeLessThan(coarse!.final.momentumMaskedL2)
  expect(study.rates[0]!.hamiltonianMaskedL2Order).toBeGreaterThan(2.0)
})

test('two-hole Brill-Lindquist strong-field short evolution: ADM mass, symmetries, puncture motion and resolution study', () => {
  const study = runSpacetimeResolutionStudy({
    resolutions: [16, 24, 32],
    tEnd: 0.45,
    baseGrid: {halfExtent: 6.0},
    evolution: {
      initialData: {
        kind: 'brill-lindquist',
        punctures: [
          {mass: 0.5, position: [1.5, 0, 0]},
          {mass: 0.5, position: [-1.5, 0, 0]},
        ],
        lapse: 'pre-collapsed',
      },
      order: 4,
      boundary: 'sommerfeld',
      gauge: {slicing: '1+log', shift: 'gamma-driver', eta: 1.0},
      cfl: 0.25,
      koEpsilon: 0.1,
      punctureMaskRadius: 1.6,
      // Fixed physical interior [-3.2, 3.2]^3 across all resolutions to isolate PDE discretization convergence from outer Sommerfeld layer
      diagnosticMargin: 2.8,
    },
  })

  const [n16, n24, n32] = study.entries
  expect(study.entries.length).toBe(3)
  expect(study.rates.length).toBe(2)

  // Constraints in fixed interior outside puncture masks converge monotonically across all 3 resolutions
  expect(n24!.initial.hamiltonianMaskedL2).toBeLessThan(n16!.initial.hamiltonianMaskedL2)
  expect(n32!.initial.hamiltonianMaskedL2).toBeLessThan(n24!.initial.hamiltonianMaskedL2)
  expect(n24!.final.hamiltonianMaskedL2).toBeLessThan(n16!.final.hamiltonianMaskedL2)
  expect(n32!.final.hamiltonianMaskedL2).toBeLessThan(n24!.final.hamiltonianMaskedL2)
  expect(n32!.final.momentumMaskedL2).toBeLessThan(n24!.final.momentumMaskedL2)
  expect(n24!.final.momentumMaskedL2).toBeLessThan(n16!.final.momentumMaskedL2)

  // Observed convergence order outside puncture masks (~3..4th order)
  expect(study.rates[0]!.hamiltonianMaskedL2Order).toBeGreaterThan(3.0)
  expect(study.rates[1]!.hamiltonianMaskedL2Order).toBeGreaterThan(3.0)

  // Verify initial metadata, symmetry, and puncture motion on a single run at N=24
  const sim = createSpacetimeEvolution({
    grid: {nx: 24, halfExtent: 6.0},
    initialData: {
      kind: 'brill-lindquist',
      punctures: [
        {mass: 0.5, position: [1.5, 0, 0]},
        {mass: 0.5, position: [-1.5, 0, 0]},
      ],
      lapse: 'pre-collapsed',
    },
    punctureMaskRadius: 1.6,
    diagnosticMargin: 2.8,
  })
  expect(sim.initialSummary.admMass).toBeCloseTo(1.0, 14)
  expect(sim.initialSummary.separation).toBeCloseTo(3.0, 14)
  expect(sim.initialSummary.punctures[0]!.interactionMass).toBeCloseTo(0.5 * (1 + 0.5 / 6), 14)

  sim.advanceTo(1.0)
  const diag = sim.diagnostics()
  expect(diag.detGammaErrorLinf).toBeLessThan(1e-13)
  expect(diag.traceAErrorLinf).toBeLessThan(1e-13)
  expect(diag.minW).toBeGreaterThan(0)
  expect(diag.minLapse).toBeGreaterThan(0)
  expect(diag.punctures.length).toBe(2)

  // Tracked punctures move toward each other symmetrically along x due to Gamma-driver shift
  const p0 = diag.punctures[0]!, p1 = diag.punctures[1]!
  expect(p0.position[0]).toBeLessThan(1.5)
  expect(p1.position[0]).toBeGreaterThan(-1.5)
  expect(Math.abs(p0.position[0] + p1.position[0])).toBeLessThan(1e-12)
  expect(Math.abs(p0.position[1])).toBeLessThan(1e-12)
  expect(Math.abs(p0.position[2])).toBeLessThan(1e-12)

  // Exact x -> -x reflection symmetry in W, alpha, and antisymmetry in beta^x
  const wLine = sim.centerLineX('W').values
  const aLine = sim.centerLineX('alpha').values
  const bxLine = sim.centerLineX('betax').values
  const n = wLine.length
  for (let i = 0; i < n; i++) {
    expect(Math.abs(wLine[i]! - wLine[n - 1 - i]!)).toBeLessThan(1e-13)
    expect(Math.abs(aLine[i]! - aLine[n - 1 - i]!)).toBeLessThan(1e-13)
    expect(Math.abs(bxLine[i]! + bxLine[n - 1 - i]!)).toBeLessThan(1e-13)
  }
})

test('unequal-mass Brill-Lindquist initial data and short evolution remain finite and consistent', () => {
  const sim = createSpacetimeEvolution({
    grid: {nx: 18, halfExtent: 5},
    initialData: {
      kind: 'brill-lindquist',
      punctures: [
        {mass: 0.6, position: [1.0, 0, 0]},
        {mass: 0.4, position: [-1.5, 0, 0]},
      ],
    },
    punctureMaskRadius: 1.2,
  })
  expect(sim.initialSummary.admMass).toBeCloseTo(1.0, 14)
  expect(sim.initialSummary.separation).toBeCloseTo(2.5, 14)
  sim.advanceTo(0.8)
  const d = sim.diagnostics()
  expect(Number.isFinite(d.hamiltonianMaskedL2)).toBe(true)
  expect(d.hamiltonianMaskedL2).toBeLessThan(0.05)
  expect(d.detGammaErrorLinf).toBeLessThan(1e-13)
})

test('gauge/stability guards, input validation, atomic step rollback and non-mutating accessors', () => {
  expect(() => createSpacetimeEvolution({grid: {nx: 4}, initialData: {kind: 'minkowski'}})).toThrow(SpacetimeError)
  expect(() => createSpacetimeEvolution({
    grid: {nx: 12},
    initialData: {kind: 'brill-lindquist', punctures: [{mass: 0.5, position: [1, 0, 0]}, {mass: 0.5, position: [1, 0, 0]}]},
  })).toThrow(/distinct positions/)
  expect(() => createSpacetimeEvolution({
    grid: {nx: 12},
    initialData: {kind: 'brill-lindquist', punctures: [{mass: -1, position: [0, 0, 0]}]},
  })).toThrow(/positive/)

  const sim = createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 3},
    initialData: {kind: 'perturbed-flat', amplitude: 0, lapseAmplitude: 1e-2},
  })
  sim.step()
  const tSaved = sim.time
  const stepsSaved = sim.steps
  const wSaved = sim.field('W')

  // CFL violation throws and rolls back atomically
  expect(() => sim.step(10.0)).toThrow(/Courant/)
  expect(sim.time).toBe(tSaved)
  expect(sim.steps).toBe(stepsSaved)
  expect(Array.from(sim.field('W'))).toEqual(Array.from(wSaved))

  // Mutating returned arrays does not alter solver state
  wSaved[0] = 999
  expect(sim.field('W')[0]).not.toBe(999)
  const slice = sim.sliceZ(5, 'alpha')
  slice[0] = -100
  expect(sim.sliceZ(5, 'alpha')[0]).toBeGreaterThan(0)
  expect(SPACETIME_FIELD_NAMES.length).toBe(24)

  // Tight lapse collapse guard aborts and rolls back the failing step atomically
  const collapseSim = createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 3},
    initialData: {kind: 'brill-lindquist', punctures: [{mass: 1, position: [0, 0, 0]}], lapse: 'unit'},
    guards: {minLapseAbort: 0.995},
  })
  expect(() => collapseSim.advanceTo(2.0)).toThrow(/Lapse collapsed/)
  expect(collapseSim.steps).toBeGreaterThan(0)
  expect(collapseSim.diagnostics().minLapse).toBeGreaterThanOrEqual(0.995)

  // Tight gauge blowup guard aborts on initialization if initial data violates bound
  expect(() => createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 3},
    initialData: {kind: 'minkowski'},
    guards: {maxLapse: 0.5},
  })).toThrow(/field bound exceeded/i)

  // Runtime gauge blowup guard (maxShift) passes initialization (beta=0), then aborts during evolution and rolls back the failing step
  const shiftGuardSim = createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 3},
    initialData: {kind: 'perturbed-flat', amplitude: 0, lapseAmplitude: 0.05, profile: 'gaussian', width: 1.0},
    guards: {maxShift: 1e-4},
  })
  let caughtShiftErr: unknown
  try {
    shiftGuardSim.advanceTo(1.5)
  } catch (err) {
    caughtShiftErr = err
  }
  expect(caughtShiftErr).toBeInstanceOf(SpacetimeError)
  expect((caughtShiftErr as SpacetimeError).code).toBe('gauge-blowup')
  expect(shiftGuardSim.diagnostics().maxBeta).toBeLessThanOrEqual(1e-4)

  // Constraint blowup guard aborts on step() and rolls back atomically
  const cSim = createSpacetimeEvolution({
    grid: {nx: 12, halfExtent: 4},
    initialData: {kind: 'brill-lindquist', punctures: [{mass: 1, position: [0, 0, 0]}]},
    guards: {maxConstraintL2: 1e-8},
  })
  expect(() => cSim.step()).toThrow(/exceeded maxConstraintL2/)
  expect(cSim.steps).toBe(0)
  expect(cSim.time).toBe(0)
})
