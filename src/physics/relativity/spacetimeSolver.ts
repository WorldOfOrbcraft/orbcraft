// 3D Cartesian vacuum BSSN moving-puncture time integrator (RK4), stability/gauge guards,
// puncture tracking and multi-resolution convergence study driver.

import {
  FIELD_ALPHA,
  FIELD_BETAX,
  FIELD_GXX,
  FIELD_W,
  SPACETIME_EVOLUTION_CAPABILITIES,
  SPACETIME_FIELD_NAMES,
  SPACETIME_NUM_FIELDS,
  SpacetimeError,
  type SpacetimeBoundaryKind,
  type SpacetimeConvergenceRate,
  type SpacetimeDiagnostics,
  type SpacetimeEvolutionOptions,
  type SpacetimeFieldName,
  type SpacetimeGaugeOptions,
  type SpacetimeGrid,
  type SpacetimeGridSpec,
  type SpacetimeGuardOptions,
  type SpacetimeInitialDataSpec,
  type SpacetimeInitialDataSummary,
  type SpacetimeMatterSource,
  type SpacetimeOrder,
  type SpacetimePuncture,
  type SpacetimeResolutionEntry,
  type SpacetimeResolutionStudy,
  type SpacetimeSample,
} from './spacetimeTypes'
import {
  allocateSpacetimeFields,
  createSpacetimeGrid,
  initializeSpacetimeFields,
} from './spacetimeInitialData'
import {
  SpacetimeWork,
  computeBssnRhs,
  enforceAlgebraicAndFloors,
  symmetric3Invert,
} from './spacetimeBssn'
import {
  computeSpacetimeDiagnostics,
  sampleFieldAt,
  sampleSpacetimeAt,
} from './spacetimeConstraints'

const DEFAULT_GAUGE: Required<SpacetimeGaugeOptions> = {
  slicing: '1+log',
  shift: 'gamma-driver',
  eta: 1.0,
  advectGauge: true,
}

const DEFAULT_GUARDS: Required<SpacetimeGuardOptions> = {
  conformalFloor: 1e-6,
  conformalClamp: 1e-8,
  maxConformalW: 10,
  lapseFloor: 1e-10,
  minLapseAbort: 0,
  maxLapse: 10,
  maxShift: 10,
  minMetricDet: 1e-6,
  cflMax: 0.6,
  maxConstraintL2: Infinity,
}

function validateGauge(g?: SpacetimeGaugeOptions): Required<SpacetimeGaugeOptions> {
  const out: Required<SpacetimeGaugeOptions> = {
    slicing: g?.slicing ?? DEFAULT_GAUGE.slicing,
    shift: g?.shift ?? DEFAULT_GAUGE.shift,
    eta: g?.eta ?? DEFAULT_GAUGE.eta,
    advectGauge: g?.advectGauge ?? DEFAULT_GAUGE.advectGauge,
  }
  if (!['1+log', 'harmonic', 'static'].includes(out.slicing)) {
    throw new SpacetimeError('invalid-input', `Invalid slicing condition: ${out.slicing}`)
  }
  if (!['gamma-driver', 'zero'].includes(out.shift)) {
    throw new SpacetimeError('invalid-input', `Invalid shift condition: ${out.shift}`)
  }
  if (!Number.isFinite(out.eta) || out.eta < 0) {
    throw new SpacetimeError('invalid-input', `Gamma-driver damping eta must be finite and >= 0`)
  }
  return out
}

function validateGuards(g?: SpacetimeGuardOptions): Required<SpacetimeGuardOptions> {
  const out: Required<SpacetimeGuardOptions> = {
    conformalFloor: g?.conformalFloor ?? DEFAULT_GUARDS.conformalFloor,
    conformalClamp: g?.conformalClamp ?? DEFAULT_GUARDS.conformalClamp,
    maxConformalW: g?.maxConformalW ?? DEFAULT_GUARDS.maxConformalW,
    lapseFloor: g?.lapseFloor ?? DEFAULT_GUARDS.lapseFloor,
    minLapseAbort: g?.minLapseAbort ?? DEFAULT_GUARDS.minLapseAbort,
    maxLapse: g?.maxLapse ?? DEFAULT_GUARDS.maxLapse,
    maxShift: g?.maxShift ?? DEFAULT_GUARDS.maxShift,
    minMetricDet: g?.minMetricDet ?? DEFAULT_GUARDS.minMetricDet,
    cflMax: g?.cflMax ?? DEFAULT_GUARDS.cflMax,
    maxConstraintL2: g?.maxConstraintL2 ?? DEFAULT_GUARDS.maxConstraintL2,
  }
  if (!(out.conformalFloor > 0 && out.conformalClamp >= 0 && out.maxConformalW > out.conformalClamp)) {
    throw new SpacetimeError('invalid-input', 'Invalid conformal factor guard thresholds')
  }
  if (!(out.lapseFloor >= 0 && out.minLapseAbort >= 0 && out.maxLapse > out.lapseFloor)) {
    throw new SpacetimeError('invalid-input', 'Invalid lapse guard thresholds')
  }
  if (!(out.maxShift > 0 && out.minMetricDet > 0 && out.cflMax > 0 && out.cflMax <= 1)) {
    throw new SpacetimeError('invalid-input', 'Invalid shift/metric/cflMax guard thresholds')
  }
  if (!(out.maxConstraintL2 > 0)) {
    throw new SpacetimeError('invalid-input', 'maxConstraintL2 must be positive')
  }
  return out
}

export class SpacetimeEvolution3D {
  readonly kind = 'direct-numerical-relativity-bssn' as const
  readonly evolved = true as const
  readonly capabilities = SPACETIME_EVOLUTION_CAPABILITIES
  readonly grid: SpacetimeGrid
  readonly order: SpacetimeOrder
  readonly boundary: SpacetimeBoundaryKind
  readonly gauge: Required<SpacetimeGaugeOptions>
  readonly guards: Required<SpacetimeGuardOptions>
  readonly cfl: number
  readonly koEpsilon: number
  readonly enforceAlgebraicConstraints: boolean
  readonly punctureMaskRadius: number
  readonly diagnosticMargin: number
  readonly initialDataSpec: SpacetimeInitialDataSpec
  readonly matterSource: SpacetimeMatterSource | undefined
  initialSummary!: SpacetimeInitialDataSummary

  time = 0
  steps = 0

  private readonly fields: Float64Array[]
  private readonly stageState: Float64Array[]
  private readonly backup: Float64Array[]
  private readonly k1: Float64Array[]
  private readonly k2: Float64Array[]
  private readonly k3: Float64Array[]
  private readonly k4: Float64Array[]
  private readonly work = new SpacetimeWork()
  private readonly punctures: readonly SpacetimePuncture[]
  private trackedPositions: [number, number, number][] = []
  private lastDt = 0
  private courant = 0
  private maxWaveSpeed = 0
  private rawMinW = 1
  private floorClamps = 0

  constructor(options: SpacetimeEvolutionOptions) {
    this.grid = createSpacetimeGrid(options.grid)
    this.order = options.order ?? 4
    if (this.order !== 2 && this.order !== 4) {
      throw new SpacetimeError('invalid-input', `Spatial finite-difference order must be 2 or 4`)
    }
    const homogeneous = options.initialData.kind === 'flat-flrw'
    this.boundary = options.boundary ?? (homogeneous ? 'periodic' : 'sommerfeld')
    if (this.boundary !== 'sommerfeld' && this.boundary !== 'periodic') {
      throw new SpacetimeError('invalid-input', `Boundary condition must be 'sommerfeld' or 'periodic'`)
    }
    if (this.boundary === 'sommerfeld') {
      const minN = this.order === 4 ? 8 : 6
      if (this.grid.nx < minN || this.grid.ny < minN || this.grid.nz < minN) {
        throw new SpacetimeError('invalid-input', `Order ${this.order} Sommerfeld grid requires at least ${minN} cells per axis`)
      }
    }
    this.gauge = validateGauge(homogeneous ? {slicing:'static',shift:'zero',...options.gauge} : options.gauge)
    this.guards = validateGuards(options.guards)
    this.cfl = options.cfl ?? 0.25
    if (!(this.cfl > 0 && this.cfl <= this.guards.cflMax)) {
      throw new SpacetimeError('invalid-input', `CFL number ${this.cfl} must satisfy 0 < cfl <= cflMax (${this.guards.cflMax})`)
    }
    this.koEpsilon = options.koEpsilon ?? (this.order === 4 ? 0.1 : 0.05)
    if (!Number.isFinite(this.koEpsilon) || this.koEpsilon < 0 || this.koEpsilon > 1) {
      throw new SpacetimeError('invalid-input', 'koEpsilon must be in [0, 1]')
    }
    this.enforceAlgebraicConstraints = options.enforceAlgebraicConstraints ?? true
    this.punctureMaskRadius = options.punctureMaskRadius ?? 2 * this.grid.dxMin
    if (!Number.isFinite(this.punctureMaskRadius) || this.punctureMaskRadius < 0) {
      throw new SpacetimeError('invalid-input', 'punctureMaskRadius must be finite and >= 0')
    }
    this.diagnosticMargin = options.diagnosticMargin ?? 0
    if (!Number.isFinite(this.diagnosticMargin) || this.diagnosticMargin < 0) {
      throw new SpacetimeError('invalid-input', 'diagnosticMargin must be finite and >= 0')
    }
    this.initialDataSpec = options.initialData
    if (options.initialData.kind === 'flat-flrw') {
      if (options.matterSource || this.boundary !== 'periodic' || this.gauge.slicing !== 'static' || this.gauge.shift !== 'zero')
        throw new SpacetimeError('invalid-input','FLRW requires periodic cosmic time and its built-in matter source')
      const {dust,radiation} = options.initialData
      this.matterSource = ({fields,index}) => {
        // W = 1/a. Evaluate conservation laws on each RK stage, without
        // imposing the analytic expansion history on the evolved geometry.
        const w = fields[FIELD_W]![index]!
        const pCov = radiation*w*w/3
        return {energy:(dust+radiation*w)*w**3,momentum:[0,0,0],stress:[pCov,0,0,pCov,0,pCov]}
      }
    } else this.matterSource = options.matterSource
    this.punctures = 'punctures' in options.initialData ? options.initialData.punctures : []

    const N = this.grid.totalPoints
    this.fields = allocateSpacetimeFields(N)
    this.stageState = allocateSpacetimeFields(N)
    this.backup = allocateSpacetimeFields(N)
    this.k1 = allocateSpacetimeFields(N)
    this.k2 = allocateSpacetimeFields(N)
    this.k3 = allocateSpacetimeFields(N)
    this.k4 = allocateSpacetimeFields(N)

    this.reset()
  }

  /** Re-initialize all fields and counters to t = 0 from `initialDataSpec`. */
  reset(): void {
    this.initialSummary = initializeSpacetimeFields(this.grid, this.fields, this.initialDataSpec)
    this.trackedPositions = this.punctures.map(p => [p.position[0], p.position[1], p.position[2]])
    this.time = 0
    this.steps = 0
    this.lastDt = 0
    this.courant = 0
    this.floorClamps = 0
    const check = enforceAlgebraicAndFloors(this.grid, this.fields, {
      ...this.guards,
      conformalClamp: 0, // preserve exact W = 0 at t=0 if a cell centre coincides with a puncture
      lapseFloor: 0,
    }, this.enforceAlgebraicConstraints)
    this.rawMinW = check.rawMinW
    this.maxWaveSpeed = this.computeWaveSpeedBound(this.fields)
  }

  private computeWaveSpeedBound(f: readonly Float64Array[]): number {
    const N = this.grid.totalPoints
    const Wf = f[FIELD_W]!, af = f[FIELD_ALPHA]!
    const bx = f[FIELD_BETAX]!, by = f[FIELD_BETAX + 1]!, bz = f[FIELD_BETAX + 2]!
    const gxx = f[FIELD_GXX]!, gxy = f[FIELD_GXX + 1]!, gxz = f[FIELD_GXX + 2]!
    const gyy = f[FIELD_GXX + 3]!, gyz = f[FIELD_GXX + 4]!, gzz = f[FIELD_GXX + 5]!
    const inv = this.work.gInv
    let vmax = 0
    for (let p = 0; p < N; p++) {
      const Wsafe = Math.max(Wf[p]!, this.guards.conformalFloor)
      const alphaSafe = Math.max(af[p]!, 0)
      const det = symmetric3Invert(gxx[p]!, gxy[p]!, gxz[p]!, gyy[p]!, gyz[p]!, gzz[p]!, inv, this.guards.minMetricDet)
      if (det <= 0) {
        throw new SpacetimeError('metric-degenerate', `Conformal metric invalid at index ${p}`, {index: p})
      }
      const gSpeed = Math.max(Math.SQRT2 * Math.sqrt(alphaSafe), 1) * Wsafe
      vmax = Math.max(
        vmax,
        Math.abs(bx[p]!) + gSpeed * Math.sqrt(Math.max(inv[0]!, 0)),
        Math.abs(by[p]!) + gSpeed * Math.sqrt(Math.max(inv[3]!, 0)),
        Math.abs(bz[p]!) + gSpeed * Math.sqrt(Math.max(inv[5]!, 0)),
      )
    }
    return vmax
  }

  /** Largest stable time step: cfl * dxMin / maxWaveSpeed. */
  stableStep(): number {
    const v = this.computeWaveSpeedBound(this.fields)
    this.maxWaveSpeed = v
    return v > 0 ? (this.cfl * this.grid.dxMin) / v : Infinity
  }

  private sampleBeta(f: readonly Float64Array[], pos: readonly [number, number, number]): [number, number, number] {
    return [
      sampleFieldAt(this.grid, f[FIELD_BETAX]!, pos[0], pos[1], pos[2]),
      sampleFieldAt(this.grid, f[FIELD_BETAX + 1]!, pos[0], pos[1], pos[2]),
      sampleFieldAt(this.grid, f[FIELD_BETAX + 2]!, pos[0], pos[1], pos[2]),
    ]
  }

  /** Advance one classical RK4 step of size `dt`. Atomic: rolls back completely on any failure. */
  step(dt = this.stableStep()): number {
    if (!(Number.isFinite(dt) && dt > 0)) {
      throw new SpacetimeError('invalid-input', `dt must be positive and finite (got ${dt})`)
    }
    const N = this.grid.totalPoints
    const params = {
      ...(this.matterSource ? {matterSource: this.matterSource} : {}),
      time: this.time,
      order: this.order,
      boundary: this.boundary,
      koEpsilon: this.koEpsilon,
      gauge: this.gauge,
      guards: this.guards,
    }

    // Snapshot committed state for atomic rollback
    for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) this.backup[f]!.set(this.fields[f]!)
    const savedPos = this.trackedPositions.map(p => [p[0], p[1], p[2]] as [number, number, number])
    const savedTime = this.time, savedSteps = this.steps, savedLastDt = this.lastDt
    const savedCourant = this.courant, savedWave = this.maxWaveSpeed
    const savedRawMinW = this.rawMinW, savedClamps = this.floorClamps

    try {
      // Stage 1
      const s1 = computeBssnRhs(this.grid, this.fields, this.k1, params, this.work)
      const cflNow = (s1.maxWaveSpeed * dt) / this.grid.dxMin
      if (cflNow > this.guards.cflMax) {
        throw new SpacetimeError('cfl-violation', `Courant number ${cflNow.toFixed(4)} exceeds cflMax=${this.guards.cflMax}`, {courant: cflNow})
      }
      const p1 = savedPos.map(pos => this.sampleBeta(this.fields, pos))

      // Stage 2
      const halfDt = 0.5 * dt
      for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
        const dst = this.stageState[f]!, y0 = this.fields[f]!, r = this.k1[f]!
        for (let p = 0; p < N; p++) dst[p] = y0[p]! + halfDt * r[p]!
      }
      const pos2 = savedPos.map((pos, idx) => [
        pos[0] - halfDt * p1[idx]![0],
        pos[1] - halfDt * p1[idx]![1],
        pos[2] - halfDt * p1[idx]![2],
      ] as [number, number, number])
      params.time = this.time + halfDt
      const s2 = computeBssnRhs(this.grid, this.stageState, this.k2, params, this.work)
      const p2 = pos2.map(pos => this.sampleBeta(this.stageState, pos))

      // Stage 3
      for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
        const dst = this.stageState[f]!, y0 = this.fields[f]!, r = this.k2[f]!
        for (let p = 0; p < N; p++) dst[p] = y0[p]! + halfDt * r[p]!
      }
      const pos3 = savedPos.map((pos, idx) => [
        pos[0] - halfDt * p2[idx]![0],
        pos[1] - halfDt * p2[idx]![1],
        pos[2] - halfDt * p2[idx]![2],
      ] as [number, number, number])
      const s3 = computeBssnRhs(this.grid, this.stageState, this.k3, params, this.work)
      const p3 = pos3.map(pos => this.sampleBeta(this.stageState, pos))

      // Stage 4
      for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
        const dst = this.stageState[f]!, y0 = this.fields[f]!, r = this.k3[f]!
        for (let p = 0; p < N; p++) dst[p] = y0[p]! + dt * r[p]!
      }
      const pos4 = savedPos.map((pos, idx) => [
        pos[0] - dt * p3[idx]![0],
        pos[1] - dt * p3[idx]![1],
        pos[2] - dt * p3[idx]![2],
      ] as [number, number, number])
      params.time = this.time + dt
      const s4 = computeBssnRhs(this.grid, this.stageState, this.k4, params, this.work)
      const p4 = pos4.map(pos => this.sampleBeta(this.stageState, pos))

      // Combine RK4 stages
      const dt6 = dt / 6
      for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
        const y = this.fields[f]!, r1 = this.k1[f]!, r2 = this.k2[f]!, r3 = this.k3[f]!, r4 = this.k4[f]!
        for (let p = 0; p < N; p++) {
          y[p] = y[p]! + dt6 * (r1[p]! + 2 * r2[p]! + 2 * r3[p]! + r4[p]!)
        }
      }
      this.trackedPositions = savedPos.map((pos, idx) => [
        pos[0] - dt6 * (p1[idx]![0] + 2 * p2[idx]![0] + 2 * p3[idx]![0] + p4[idx]![0]),
        pos[1] - dt6 * (p1[idx]![1] + 2 * p2[idx]![1] + 2 * p3[idx]![1] + p4[idx]![1]),
        pos[2] - dt6 * (p1[idx]![2] + 2 * p2[idx]![2] + 2 * p3[idx]![2] + p4[idx]![2]),
      ])

      const post = enforceAlgebraicAndFloors(this.grid, this.fields, this.guards, this.enforceAlgebraicConstraints)
      const maxWave = Math.max(s1.maxWaveSpeed, s2.maxWaveSpeed, s3.maxWaveSpeed, s4.maxWaveSpeed)
      this.time += dt
      this.steps++
      this.lastDt = dt
      this.maxWaveSpeed = maxWave
      this.courant = (maxWave * dt) / this.grid.dxMin
      this.rawMinW = post.rawMinW
      this.floorClamps += post.floorClamps

      if (Number.isFinite(this.guards.maxConstraintL2)) {
        const diag = this.diagnostics()
        if (diag.hamiltonianMaskedL2 > this.guards.maxConstraintL2) {
          throw new SpacetimeError('constraint-blowup', `Hamiltonian L2 ${diag.hamiltonianMaskedL2} exceeded maxConstraintL2=${this.guards.maxConstraintL2}`, {
            hamiltonianMaskedL2: diag.hamiltonianMaskedL2,
          })
        }
      }

      return dt
    } catch (error) {
      for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) this.fields[f]!.set(this.backup[f]!)
      this.trackedPositions = savedPos
      this.time = savedTime
      this.steps = savedSteps
      this.lastDt = savedLastDt
      this.courant = savedCourant
      this.maxWaveSpeed = savedWave
      this.rawMinW = savedRawMinW
      this.floorClamps = savedClamps
      throw error
    }
  }

  /** Advance to `tEnd` using CFL-limited steps (last step clipped cleanly to `tEnd`). */
  advanceTo(tEnd: number, options: {readonly maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 100_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) {
      throw new SpacetimeError('invalid-input', `tEnd (${tEnd}) must be finite and >= current time (${this.time})`)
    }
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) {
        throw new SpacetimeError('step-budget', `Exceeded maxSteps=${maxSteps} before reaching t=${tEnd}`, {time: this.time})
      }
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  /** Compute Hamiltonian, Momentum, BSSN algebraic/Gamma constraints and puncture diagnostics. */
  diagnostics(): SpacetimeDiagnostics {
    return computeSpacetimeDiagnostics(
      this.grid,
      this.fields,
      {
        time: this.time,
        ...(this.matterSource ? {matterSource: this.matterSource} : {}),
        steps: this.steps,
        lastDt: this.lastDt,
        courant: this.courant,
        maxWaveSpeed: this.maxWaveSpeed,
        rawMinW: this.rawMinW,
        floorClamps: this.floorClamps,
        order: this.order,
        boundary: this.boundary,
        conformalFloor: this.guards.conformalFloor,
        punctures: this.punctures,
        trackedPositions: this.trackedPositions,
        punctureMaskRadius: this.punctureMaskRadius,
        diagnosticMargin: this.diagnosticMargin,
      },
      this.work,
    )
  }

  /** Copy one evolved field into a fresh Float64Array (never exposes internal mutable buffers). */
  field(name: SpacetimeFieldName): Float64Array {
    const idx = SPACETIME_FIELD_NAMES.indexOf(name)
    if (idx < 0) throw new SpacetimeError('invalid-input', `Unknown spacetime field: ${name}`)
    return this.fields[idx]!.slice()
  }

  /** Internal read-only snapshot of all 24 fields (copies each buffer). */
  snapshotFields(): Float64Array[] {
    return this.fields.map(f => f.slice())
  }

  /** Trilinear sample of key spacetime fields at arbitrary coordinate (x, y, z). */
  sampleAt(x: number, y: number, z: number): SpacetimeSample {
    return sampleSpacetimeAt(this.grid, this.fields, x, y, z)
  }

  /** Extract the x-line profile at central (j = floor(ny/2), k = floor(nz/2)). */
  centerLineX(name: SpacetimeFieldName): {x: Float64Array; values: Float64Array} {
    const idx = SPACETIME_FIELD_NAMES.indexOf(name)
    if (idx < 0) throw new SpacetimeError('invalid-input', `Unknown spacetime field: ${name}`)
    const arr = this.fields[idx]!
    const {nx, ny, nz, xMin, dx} = this.grid
    const j = Math.floor(ny / 2), k = Math.floor(nz / 2)
    const x = new Float64Array(nx), values = new Float64Array(nx)
    for (let i = 0; i < nx; i++) {
      x[i] = xMin + (i + 0.5) * dx
      values[i] = arr[(k * ny + j) * nx + i]!
    }
    return {x, values}
  }

  /** Extract a 2D z-plane slice at cell index `kIndex`. */
  sliceZ(kIndex: number, name: SpacetimeFieldName): Float64Array {
    const idx = SPACETIME_FIELD_NAMES.indexOf(name)
    if (idx < 0) throw new SpacetimeError('invalid-input', `Unknown spacetime field: ${name}`)
    if (!Number.isInteger(kIndex) || kIndex < 0 || kIndex >= this.grid.nz) {
      throw new SpacetimeError('invalid-input', `kIndex ${kIndex} out of [0, ${this.grid.nz - 1}]`)
    }
    const nxy = this.grid.nx * this.grid.ny
    return this.fields[idx]!.slice(kIndex * nxy, (kIndex + 1) * nxy)
  }

  /** Plain-language summary explicitly distinguishing direct BSSN evolution from a converged BBH merger. */
  describe(): string {
    return (
      `Direct 3D Cartesian ${this.matterSource ? 'matter-sourced' : 'vacuum'} BSSN-W evolution (${this.grid.nx}x${this.grid.ny}x${this.grid.nz}, order ${this.order}, ` +
      `${this.boundary} BC, ${this.gauge.slicing}/${this.gauge.shift}, t=${this.time.toFixed(3)} M): ` +
      `integrates Einstein equations directly on a uniform grid; NOT a converged BBH inspiral-merger-ringdown waveform generator ` +
      `(no AMR, no Bowen-York spin/boost, no wave-zone Psi4 extraction).`
    )
  }
}

export function createSpacetimeEvolution(options: SpacetimeEvolutionOptions): SpacetimeEvolution3D {
  return new SpacetimeEvolution3D(options)
}

export interface SpacetimeResolutionStudyOptions {
  readonly resolutions: readonly number[]
  readonly tEnd: number
  readonly baseGrid: Omit<SpacetimeGridSpec, 'nx' | 'ny' | 'nz'>
  readonly evolution: Omit<SpacetimeEvolutionOptions, 'grid'>
}

const logOrder = (eCoarse: number, eFine: number, r: number): number => {
  if (!(eCoarse > 0 && eFine > 0) || !(r > 1)) return NaN
  return Math.log(eCoarse / eFine) / Math.log(r)
}

/**
 * Run the same physical initial data and evolution settings across multiple uniform grid resolutions
 * and report constraint norms and pairwise observed convergence orders.
 */
export function runSpacetimeResolutionStudy(options: SpacetimeResolutionStudyOptions): SpacetimeResolutionStudy {
  if (options.resolutions.length < 2) {
    throw new SpacetimeError('invalid-input', 'Resolution study requires at least 2 grid resolutions')
  }
  const entries: SpacetimeResolutionEntry[] = []
  for (const n of options.resolutions) {
    const sim = createSpacetimeEvolution({
      ...options.evolution,
      grid: {...options.baseGrid, nx: n},
    })
    const initial = sim.diagnostics()
    sim.advanceTo(options.tEnd)
    const final = sim.diagnostics()
    entries.push({
      nx: sim.grid.nx,
      ny: sim.grid.ny,
      nz: sim.grid.nz,
      dx: sim.grid.dx,
      steps: sim.steps,
      time: sim.time,
      initial,
      final,
    })
  }
  const rates: SpacetimeConvergenceRate[] = []
  for (let i = 1; i < entries.length; i++) {
    const c = entries[i - 1]!, f = entries[i]!
    const ratio = c.dx / f.dx
    rates.push({
      coarseNx: c.nx,
      fineNx: f.nx,
      refinementRatio: ratio,
      hamiltonianMaskedL2Order: logOrder(c.final.hamiltonianMaskedL2, f.final.hamiltonianMaskedL2, ratio),
      hamiltonianL2Order: logOrder(c.final.hamiltonianL2, f.final.hamiltonianL2, ratio),
      momentumMaskedL2Order: logOrder(c.final.momentumMaskedL2, f.final.momentumMaskedL2, ratio),
      gammaConstraintL2Order: logOrder(c.final.gammaConstraintL2, f.final.gammaConstraintL2, ratio),
    })
  }
  return {entries, rates}
}
