// Building Block 10: Conservative multi-level 3D GRMHD AMR patch integrator and conservation/divB auditor.
// Reuses `kerrFluidMetric.ts`, `kerrFluidPhysics.ts`, and `kerrFluidSolver.ts` interfaces.

import {createKerrFluidMetricSample} from './kerrFluidMetric'
import type {KerrFluidMetric, KerrFluidMetricSample} from './kerrFluidMetric'
import {
  covariantForceToEvolvedSource,
  evaluateKerrFluid,
  KerrFluidError,
  KerrFluidWork,
  packConserved3D,
  packFlux3D,
  recoverPrimitive3DInto,
  sourceFromWork3D,
  wavespeedsFromWork3D,
} from './kerrFluidPhysics'
import type {
  KerrFluidConserved,
  KerrFluidCovariantForce,
  KerrFluidEos,
  KerrFluidPrimitive,
} from './kerrFluidPhysics'
import type {
  KerrFluidAxisBoundary,
  KerrFluidBoundary,
  KerrFluidDivergenceControl,
  KerrFluidExternalSource,
  KerrFluidPrimitiveInput,
} from './kerrFluidSolver'
import {
  AMR_DEFAULT_NG,
  AMR_METRIC_STRIDE,
  AmrMetricCache3D,
  createAmrBox3D,
  createPatchGeometry,
  discoverCoarseFineInterfaces,
  readAmrMetric,
  validateProperNesting2to1,
} from './magneticAmrTopology'
import type {
  AmrBox3D,
  AmrDomain3D,
  AmrPatchGeometry,
  CoarseFineEdgePair,
  CoarseFineFacePair,
} from './magneticAmrTopology'
import {
  amrSlope,
  computeCellConservationTotals3D,
  prolongateFluidCells3D,
  restrictFluidCells3D,
  syncCellMagneticFromFaces3D,
} from './magneticAmrCellTransfer'
import type {AmrSlopeMode} from './magneticAmrCellTransfer'
import {prolongateStaggeredPatch3D, reconstructInteriorFineFacesBalsara3D} from './magneticAmrFaceProlongation'
import {patchDivergenceStats3D, restrictFaceFluxes3D} from './magneticAmrFaceRestriction'
import {AmrFluxRefluxRegister3D} from './magneticAmrReflux'
import {AmrCurlRefluxRegister3D} from './magneticAmrCurlReflux'
import {
  AmrSubcycleClock,
  interpolateConservedInTime3D,
  interpolateFacesInTime3D,
  planSubcycleSteps,
} from './magneticAmrSubcycle'
import {recoverPatchPrimitives3D} from './magneticAmrRecovery'
import type {AmrFloorPolicy} from './magneticAmrRecovery'
import {
  buildCoveredMask3D,
  computeGrmhdErrorIndicators3D,
  planRefinedBoxesFromTags3D,
} from './magneticAmrTagging'
import type {AmrTaggingCriteria} from './magneticAmrTagging'

const NV = 8
const NQ = 5

const makeArrays = (count: number, len: number) => Array.from({length: count}, () => new Float64Array(len))

function hllFluxAmr(
  riemann: 'hll' | 'llf',
  sL: number,
  sR: number,
  uL: Float64Array,
  uR: Float64Array,
  fL: Float64Array,
  fR: Float64Array,
  sg: number,
  out: Float64Array,
  outBase: number,
): void {
  if (riemann === 'llf') {
    const a = Math.max(Math.abs(sL), Math.abs(sR))
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (0.5 * (fL[k]! + fR[k]!) - 0.5 * a * (uR[k]! - uL[k]!))
    }
    return
  }
  if (sL >= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fL[k]!
  } else if (sR <= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fR[k]!
  } else {
    const inv = 1 / (sR - sL), srsl = sL * sR
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (sR * fL[k]! - sL * fR[k]! + srsl * (uR[k]! - uL[k]!)) * inv
    }
  }
}

export interface MagneticAmr3DOptions {
  metric: KerrFluidMetric
  eos: KerrFluidEos
  domain: {
    x1: [number, number]
    x2: [number, number]
    x3: [number, number]
  }
  baseCells: [number, number, number]
  boundary?: {
    x1?: KerrFluidAxisBoundary
    x2?: KerrFluidAxisBoundary
    x3?: KerrFluidAxisBoundary
  }
  riemann?: 'hll' | 'llf'
  reconstruction?: AmrSlopeMode
  integrator?: 'euler' | 'rk2' | 'rk3'
  divergenceControl?: KerrFluidDivergenceControl
  cfl?: number
  floors?: AmrFloorPolicy
  externalSource?: KerrFluidExternalSource
  /** Maximum refinement level (0 = uniform root only). Default 2. */
  maxLevel?: number
  /** Minimum integer temporal subcycle ratio per level. Default 2. */
  subcycleRatio?: number
  /** Optional initial patch boxes per level (including level 0 root, or levels 1..maxLevel). */
  initialBoxes?: readonly (readonly AmrBox3D[])[]
}

export interface LevelDivergenceStats {
  readonly level: number
  readonly patchCount: number
  readonly leafCells: number
  readonly maxDivB: number
  readonly l2DivB: number
}

export interface MagneticAmrDiagnostics {
  readonly time: number
  readonly steps: number
  readonly lastDt: number
  readonly levels: number
  readonly patchCount: number
  readonly leafCellCount: number
  readonly totals: {
    readonly mass: number
    readonly momentum1: number
    readonly momentum2: number
    readonly momentum3: number
    readonly energy: number
    readonly fluxB1: number
    readonly fluxB2: number
    readonly fluxB3: number
  }
  readonly budgetResidual: readonly number[]
  readonly radiationTotals: {
    readonly energy: number
    readonly momentum1: number
    readonly momentum2: number
    readonly momentum3: number
  }
  readonly minDensity: number
  readonly minPressure: number
  readonly maxLorentz: number
  readonly maxMagnetization: number
  readonly courant: number
  readonly maxDivergenceB: number
  readonly l2DivergenceB: number
  readonly perLevelDivergenceB: readonly LevelDivergenceStats[]
  readonly floorCells: number
  readonly recoveryFailures: number
  readonly maxRecoveryIterations: number
  readonly refluxCount: number
  readonly curlCorrectionCount: number
}

export interface AmrRegridReport {
  readonly levels: number
  readonly patchCount: number
  readonly leafCells: number
  readonly maxDivergenceB: number
}

/** Single 3D GRMHD AMR patch holding conserved, primitive, staggered magnetic flux and RK buffers. */
export class MagneticAmrPatch3D {
  readonly geom: AmrPatchGeometry
  readonly metricCache: AmrMetricCache3D

  Q: Float64Array[]
  P: Float64Array[]
  Phi1: Float64Array
  Phi2: Float64Array
  Phi3: Float64Array
  coveredMask: Uint8Array

  readonly startQ: Float64Array[]
  readonly startPhi1: Float64Array
  readonly startPhi2: Float64Array
  readonly startPhi3: Float64Array

  readonly interpQ: Float64Array[]
  readonly interpPhi1: Float64Array
  readonly interpPhi2: Float64Array
  readonly interpPhi3: Float64Array

  readonly backupQ: Float64Array[]
  readonly backupP: Float64Array[]
  readonly backupPhi1: Float64Array
  readonly backupPhi2: Float64Array
  readonly backupPhi3: Float64Array

  readonly stage1Q: Float64Array[]
  readonly stage2Q: Float64Array[]
  readonly rhsQ: Float64Array[][]
  readonly stage1P1: Float64Array
  readonly stage1P2: Float64Array
  readonly stage1P3: Float64Array
  readonly stage2P1: Float64Array
  readonly stage2P2: Float64Array
  readonly stage2P3: Float64Array
  readonly rhsP1: Float64Array[]
  readonly rhsP2: Float64Array[]
  readonly rhsP3: Float64Array[]

  readonly vc1: Float64Array
  readonly vc2: Float64Array
  readonly vc3: Float64Array

  readonly f1Flux: Float64Array
  readonly f2Flux: Float64Array
  readonly f3Flux: Float64Array
  readonly f1SL: Float64Array
  readonly f1SR: Float64Array
  readonly f2SL: Float64Array
  readonly f2SR: Float64Array
  readonly f3SL: Float64Array
  readonly f3SR: Float64Array

  readonly emf1: Float64Array
  readonly emf2: Float64Array
  readonly emf3: Float64Array

  readonly accumEmf1: Float64Array
  readonly accumEmf2: Float64Array
  readonly accumEmf3: Float64Array

  constructor(geom: AmrPatchGeometry, metric: KerrFluidMetric) {
    this.geom = geom
    this.metricCache = new AmrMetricCache3D(geom, metric)
    const {nx1, nx2, nx3, totalCells, cells: [n1, n2, n3]} = geom
    const f1Len = (nx1 + 1) * nx2 * nx3
    const f2Len = nx1 * (nx2 + 1) * nx3
    const f3Len = nx1 * nx2 * (nx3 + 1)

    this.Q = makeArrays(NV, totalCells)
    this.P = makeArrays(NV, totalCells)
    this.Phi1 = new Float64Array(f1Len)
    this.Phi2 = new Float64Array(f2Len)
    this.Phi3 = new Float64Array(f3Len)
    this.coveredMask = new Uint8Array(n1 * n2 * n3)

    this.startQ = makeArrays(NV, totalCells)
    this.startPhi1 = new Float64Array(f1Len)
    this.startPhi2 = new Float64Array(f2Len)
    this.startPhi3 = new Float64Array(f3Len)

    this.interpQ = makeArrays(NV, totalCells)
    this.interpPhi1 = new Float64Array(f1Len)
    this.interpPhi2 = new Float64Array(f2Len)
    this.interpPhi3 = new Float64Array(f3Len)

    this.backupQ = makeArrays(NV, totalCells)
    this.backupP = makeArrays(NV, totalCells)
    this.backupPhi1 = new Float64Array(f1Len)
    this.backupPhi2 = new Float64Array(f2Len)
    this.backupPhi3 = new Float64Array(f3Len)

    this.stage1Q = makeArrays(NV, totalCells)
    this.stage2Q = makeArrays(NV, totalCells)
    this.rhsQ = [makeArrays(NV, totalCells), makeArrays(NV, totalCells), makeArrays(NV, totalCells)]

    this.stage1P1 = new Float64Array(f1Len)
    this.stage1P2 = new Float64Array(f2Len)
    this.stage1P3 = new Float64Array(f3Len)
    this.stage2P1 = new Float64Array(f1Len)
    this.stage2P2 = new Float64Array(f2Len)
    this.stage2P3 = new Float64Array(f3Len)
    this.rhsP1 = makeArrays(3, f1Len)
    this.rhsP2 = makeArrays(3, f2Len)
    this.rhsP3 = makeArrays(3, f3Len)

    this.vc1 = new Float64Array(totalCells)
    this.vc2 = new Float64Array(totalCells)
    this.vc3 = new Float64Array(totalCells)

    this.f1Flux = new Float64Array(f1Len * NV)
    this.f2Flux = new Float64Array(f2Len * NV)
    this.f3Flux = new Float64Array(f3Len * NV)
    this.f1SL = new Float64Array(f1Len); this.f1SR = new Float64Array(f1Len)
    this.f2SL = new Float64Array(f2Len); this.f2SR = new Float64Array(f2Len)
    this.f3SL = new Float64Array(f3Len); this.f3SR = new Float64Array(f3Len)

    this.emf1 = new Float64Array(totalCells)
    this.emf2 = new Float64Array(totalCells)
    this.emf3 = new Float64Array(totalCells)

    this.accumEmf1 = new Float64Array(totalCells)
    this.accumEmf2 = new Float64Array(totalCells)
    this.accumEmf3 = new Float64Array(totalCells)
  }

  snapshotStart(): void {
    for (let m = 0; m < NV; m++) this.startQ[m]!.set(this.Q[m]!)
    this.startPhi1.set(this.Phi1)
    this.startPhi2.set(this.Phi2)
    this.startPhi3.set(this.Phi3)
  }

  snapshotBackup(): void {
    for (let m = 0; m < NV; m++) {
      this.backupQ[m]!.set(this.Q[m]!)
      this.backupP[m]!.set(this.P[m]!)
    }
    this.backupPhi1.set(this.Phi1)
    this.backupPhi2.set(this.Phi2)
    this.backupPhi3.set(this.Phi3)
  }

  restoreBackup(): void {
    for (let m = 0; m < NV; m++) {
      this.Q[m]!.set(this.backupQ[m]!)
      this.P[m]!.set(this.backupP[m]!)
    }
    this.Phi1.set(this.backupPhi1)
    this.Phi2.set(this.backupPhi2)
    this.Phi3.set(this.backupPhi3)
  }

  primitive(i: number, j: number, k: number): KerrFluidPrimitive {
    const [n1, n2, n3] = this.geom.cells
    if (i < 0 || i >= n1 || j < 0 || j >= n2 || k < 0 || k >= n3) {
      throw new KerrFluidError('invalid-input', `Patch cell (${i}, ${j}, ${k}) out of bounds`)
    }
    const c = this.geom.cellIdx(i + this.geom.ng, j + this.geom.ng, k + this.geom.ng)
    return {
      rho: this.P[0]![c]!, p: this.P[1]![c]!,
      v1: this.P[2]![c]!, v2: this.P[3]![c]!, v3: this.P[4]![c]!,
      b1: this.P[5]![c]!, b2: this.P[6]![c]!, b3: this.P[7]![c]!,
    }
  }

  conserved(i: number, j: number, k: number): KerrFluidConserved {
    const [n1, n2, n3] = this.geom.cells
    if (i < 0 || i >= n1 || j < 0 || j >= n2 || k < 0 || k >= n3) {
      throw new KerrFluidError('invalid-input', `Patch cell (${i}, ${j}, ${k}) out of bounds`)
    }
    const c = this.geom.cellIdx(i + this.geom.ng, j + this.geom.ng, k + this.geom.ng)
    const sg = this.metricCache.cellSqrtGamma(c)
    return {
      D: this.Q[0]![c]! / sg, s1: this.Q[1]![c]! / sg, s2: this.Q[2]![c]! / sg, s3: this.Q[3]![c]! / sg,
      e: this.Q[4]![c]! / sg, b1: this.Q[5]![c]! / sg, b2: this.Q[6]![c]! / sg, b3: this.Q[7]![c]! / sg,
    }
  }
}

interface LevelInterface {
  faces: readonly CoarseFineFacePair[]
  edges: readonly CoarseFineEdgePair[]
  fluxRegister: AmrFluxRefluxRegister3D
  curlRegister: AmrCurlRefluxRegister3D
  // Fast lookup: for each fine patch, list of (faceIdx, subFaceIdx, fineFaceCoord)
  fineFaceLookup: {faceIdx: number; axis: 0 | 1 | 2; fi: number; fj: number; fk: number}[][]
  // Fast lookup: for each fine patch, list of (edgeIdx, edgeAxis, e0, e1)
  fineEdgeLookup: {
    edgeIdx: number
    edgeAxis: 0 | 1 | 2
    e0: readonly [number, number, number]
    e1: readonly [number, number, number]
  }[][]
}

/**
 * Multi-level conservative 3D ideal GRMHD AMR solver on a fixed stationary metric,
 * combining Berger–Oliger subcycling, Balsara divergence-free face prolongation,
 * 4-to-1 face restriction, fluid flux reflux, CT edge-EMF curl reflux, guarded primitive recovery,
 * and multi-physics error tagging.
 */
export class MagneticAmr3D {
  readonly metric: KerrFluidMetric
  readonly eos: KerrFluidEos
  readonly domain: AmrDomain3D
  readonly baseCells: readonly [number, number, number]
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: AmrSlopeMode
  readonly integrator: 'euler' | 'rk2' | 'rk3'
  readonly divergenceControl: KerrFluidDivergenceControl
  readonly cfl: number
  readonly floors?: AmrFloorPolicy
  readonly maxLevel: number
  readonly subcycleRatio: number
  externalSource?: KerrFluidExternalSource

  time = 0
  steps = 0

  private readonly bcs: [
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
  ]
  private readonly periodic: readonly [boolean, boolean, boolean]

  private levels: MagneticAmrPatch3D[][] = []
  private interfaces: LevelInterface[] = []
  private clock: AmrSubcycleClock

  private readonly work = [new KerrFluidWork(), new KerrFluidWork()]
  private readonly gScratch = [createKerrFluidMetricSample(), createKerrFluidMetricSample()]
  private readonly pl: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly pr: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly pc: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly cc: KerrFluidConserved = {D: 0, s1: 0, s2: 0, s3: 0, e: 0, b1: 0, b2: 0, b3: 0}
  private readonly uL = new Float64Array(NV)
  private readonly uR = new Float64Array(NV)
  private readonly fL = new Float64Array(NV)
  private readonly fR = new Float64Array(NV)
  private readonly src3 = new Float64Array(3)
  private readonly pk = new Float64Array(NV)
  private readonly radForce: KerrFluidCovariantForce = {gt: 0, gx1: 0, gx2: 0, gx3: 0}
  private readonly radCoord: [number, number, number] = [0, 0, 0]
  private readonly radCell: [number, number, number] = [0, 0, 0]

  private initialTotals: Float64Array = new Float64Array(NV)
  private readonly boundaryNet = new Float64Array(NV)
  private readonly geomSourceIntegral = new Float64Array(NQ)
  private readonly extSourceIntegral = new Float64Array(NQ)
  private readonly floorChange = new Float64Array(NQ)

  private floorCells = 0
  private recoveryFailures = 0
  private maxRecoveryIterations = 0
  private lastDt = 0
  private courant = 0
  private refluxCount = 0
  private curlCorrectionCount = 0

  constructor(options: MagneticAmr3DOptions) {
    this.metric = options.metric
    this.eos = options.eos
    if (!(this.eos.gamma > 1 && this.eos.gamma <= 2)) {
      throw new KerrFluidError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2')
    }
    this.domain = {
      x1: [options.domain.x1[0], options.domain.x1[1]],
      x2: [options.domain.x2[0], options.domain.x2[1]],
      x3: [options.domain.x3[0], options.domain.x3[1]],
    }
    this.baseCells = [options.baseCells[0], options.baseCells[1], options.baseCells[2]]
    this.riemann = options.riemann ?? 'hll'
    this.reconstruction = options.reconstruction ?? 'mc'
    this.integrator = options.integrator ?? 'rk3'
    this.divergenceControl = options.divergenceControl ?? 'uct'
    this.cfl = options.cfl ?? 0.4
    this.floors = options.floors
    this.externalSource = options.externalSource
    this.maxLevel = options.maxLevel ?? 2
    this.subcycleRatio = options.subcycleRatio ?? 2

    if (
      !(this.cfl > 0 && this.cfl <= 1)
      || !['hll', 'llf'].includes(this.riemann)
      || !['constant', 'minmod', 'mc'].includes(this.reconstruction)
      || !['euler', 'rk2', 'rk3'].includes(this.integrator)
      || !['uct', 'flux-ct', 'none'].includes(this.divergenceControl)
      || !Number.isInteger(this.maxLevel) || this.maxLevel < 0 || this.maxLevel > 8
      || !Number.isInteger(this.subcycleRatio) || this.subcycleRatio < 1
    ) {
      throw new KerrFluidError('invalid-input', 'Invalid AMR solver options')
    }

    const normAxis = (b?: KerrFluidAxisBoundary) => {
      const low = b?.low ?? {kind: 'outflow' as const}
      const high = b?.high ?? {kind: 'outflow' as const}
      if ((low.kind === 'periodic') !== (high.kind === 'periodic')) {
        throw new KerrFluidError('invalid-input', 'Periodic boundaries must be set on both ends of an axis')
      }
      return {low, high}
    }
    this.bcs = [normAxis(options.boundary?.x1), normAxis(options.boundary?.x2), normAxis(options.boundary?.x3)]
    this.periodic = [
      this.bcs[0].low.kind === 'periodic',
      this.bcs[1].low.kind === 'periodic',
      this.bcs[2].low.kind === 'periodic',
    ]

    this.clock = new AmrSubcycleClock(this.maxLevel + 1)

    const rootBox = createAmrBox3D(0, this.baseCells[0], 0, this.baseCells[1], 0, this.baseCells[2])
    let boxes: AmrBox3D[][]
    if (options.initialBoxes && options.initialBoxes.length > 0) {
      const first = options.initialBoxes[0]!
      const isRootFirst = first.length === 1
        && first[0]!.i0 === rootBox.i0 && first[0]!.i1 === rootBox.i1
        && first[0]!.j0 === rootBox.j0 && first[0]!.j1 === rootBox.j1
        && first[0]!.k0 === rootBox.k0 && first[0]!.k1 === rootBox.k1
      boxes = isRootFirst
        ? options.initialBoxes.map(arr => [...arr])
        : [[rootBox], ...options.initialBoxes.map(arr => [...arr])]
    } else {
      boxes = [[rootBox]]
    }
    this.rebuildHierarchy(boxes)
  }

  get levelCount(): number { return this.levels.length }

  patchesAtLevel(level: number): readonly MagneticAmrPatch3D[] {
    return this.levels[level] ?? []
  }

  private rebuildHierarchy(levelBoxes: readonly (readonly AmrBox3D[])[]): void {
    const trimmed = [...levelBoxes]
    while (trimmed.length > 1 && trimmed[trimmed.length - 1]!.length === 0) trimmed.pop()
    if (trimmed.length - 1 > this.maxLevel) {
      throw new KerrFluidError('invalid-input', 'AMR hierarchy exceeds maxLevel')
    }
    validateProperNesting2to1(trimmed, this.baseCells, this.periodic)

    this.levels = trimmed.map((boxes, lvl) =>
      boxes.map(box => new MagneticAmrPatch3D(
        createPatchGeometry(lvl, box, this.domain, this.baseCells, AMR_DEFAULT_NG),
        this.metric,
      )),
    )

    // Update covered masks
    for (let l = 0; l < this.levels.length; l++) {
      const fineBoxes = l + 1 < this.levels.length ? trimmed[l + 1]! : []
      for (const patch of this.levels[l]!) {
        patch.coveredMask = buildCoveredMask3D(patch.geom, fineBoxes)
      }
    }

    // Build coarse-fine interfaces between level l and l+1
    this.interfaces = []
    for (let l = 0; l + 1 < this.levels.length; l++) {
      const cPatches = this.levels[l]!
      const fPatches = this.levels[l + 1]!
      const fGeoms = fPatches.map(p => p.geom)
      const allFaces: CoarseFineFacePair[] = []
      const allEdges: CoarseFineEdgePair[] = []
      for (let cIdx = 0; cIdx < cPatches.length; cIdx++) {
        const {faces, edges} = discoverCoarseFineInterfaces(cPatches[cIdx]!.geom, fGeoms, this.periodic, cIdx)
        allFaces.push(...faces)
        allEdges.push(...edges)
      }
      const fineFaceLookup = fPatches.map(() => [] as {faceIdx: number; axis: 0 | 1 | 2; fi: number; fj: number; fk: number}[])
      for (let fIdx = 0; fIdx < allFaces.length; fIdx++) {
        const pair = allFaces[fIdx]!
        const list = fineFaceLookup[pair.finePatchIndex]!
        for (const [fi, fj, fk] of pair.fineFaces) {
          list.push({faceIdx: fIdx, axis: pair.axis, fi, fj, fk})
        }
      }
      const fineEdgeLookup = fPatches.map(() => [] as {
        edgeIdx: number
        edgeAxis: 0 | 1 | 2
        e0: readonly [number, number, number]
        e1: readonly [number, number, number]
      }[])
      for (let eIdx = 0; eIdx < allEdges.length; eIdx++) {
        const pair = allEdges[eIdx]!
        fineEdgeLookup[pair.finePatchIndex]!.push({
          edgeIdx: eIdx,
          edgeAxis: pair.edgeAxis,
          e0: pair.fineEdges[0],
          e1: pair.fineEdges[1],
        })
      }
      this.interfaces.push({
        faces: allFaces,
        edges: allEdges,
        fluxRegister: new AmrFluxRefluxRegister3D(allFaces, this.divergenceControl === 'none' ? NV : NQ),
        curlRegister: new AmrCurlRefluxRegister3D(allEdges),
        fineFaceLookup,
        fineEdgeLookup,
      })
    }
  }

  /** Initialize fluid + cell-sampled magnetic field across all active AMR levels from `fn(x1, x2, x3)`. */
  initialize(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    const w = this.work[0]!, g = this.gScratch[0]!, u = this.pk
    for (let l = 0; l < this.levels.length; l++) {
      for (const patch of this.levels[l]!) {
        const {geom, metricCache, Q, P, Phi1, Phi2, Phi3} = patch
        const {ng, cells: [n1, n2, n3]} = geom
        for (let c1 = 0; c1 < n1; c1++) {
          const i = c1 + ng, x1 = geom.x1c[i]!
          for (let c2 = 0; c2 < n2; c2++) {
            const j = c2 + ng, x2 = geom.x2c[j]!
            for (let c3 = 0; c3 < n3; c3++) {
              const k = c3 + ng, x3 = geom.x3c[k]!
              const c = geom.cellIdx(i, j, k)
              const s = fn(x1, x2, x3)
              const p: KerrFluidPrimitive = {
                rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
                b1: s.b1 ?? 0, b2: s.b2 ?? 0, b3: s.b3 ?? 0,
              }
              metricCache.readCellMetric(c, g, false)
              if (!evaluateKerrFluid(p, g, this.eos, w)) {
                throw new KerrFluidError('invalid-state', `Invalid initial state at (${x1}, ${x2}, ${x3})`, {x1, x2, x3})
              }
              const sg = metricCache.cellSqrtGamma(c)
              packConserved3D(w, p, g, u)
              for (let m = 0; m < NV; m++) Q[m]![c] = sg * u[m]!
              P[0]![c] = p.rho; P[1]![c] = p.p
              P[2]![c] = p.v1; P[3]![c] = p.v2; P[4]![c] = p.v3
              P[5]![c] = p.b1; P[6]![c] = p.b2; P[7]![c] = p.b3
            }
          }
        }
        if (this.divergenceControl !== 'none') {
          for (let i = ng; i <= ng + n1; i++) {
            for (let j = ng; j < ng + n2; j++) {
              for (let k = ng; k < ng + n3; k++) {
                const f = geom.f1Idx(i, j, k), sg = metricCache.f1Met[f * AMR_METRIC_STRIDE + 10]!
                const s = fn(geom.x1f[i]!, geom.x2c[j]!, geom.x3c[k]!)
                Phi1[f] = sg * (s.b1 ?? 0)
              }
            }
          }
          for (let i = ng; i < ng + n1; i++) {
            for (let j = ng; j <= ng + n2; j++) {
              for (let k = ng; k < ng + n3; k++) {
                const f = geom.f2Idx(i, j, k), sg = metricCache.f2Met[f * AMR_METRIC_STRIDE + 10]!
                const s = fn(geom.x1c[i]!, geom.x2f[j]!, geom.x3c[k]!)
                Phi2[f] = sg * (s.b2 ?? 0)
              }
            }
          }
          for (let i = ng; i < ng + n1; i++) {
            for (let j = ng; j < ng + n2; j++) {
              for (let k = ng; k <= ng + n3; k++) {
                const f = geom.f3Idx(i, j, k), sg = metricCache.f3Met[f * AMR_METRIC_STRIDE + 10]!
                const s = fn(geom.x1c[i]!, geom.x2c[j]!, geom.x3f[k]!)
                Phi3[f] = sg * (s.b3 ?? 0)
              }
            }
          }
          syncCellMagneticFromFaces3D(Phi1, Phi2, Phi3, Q, geom)
        }
      }
    }
    this.synchronizeCoarseFromFineAllLevels()
    this.resetCounters()
  }

  /**
   * Initialize fluid from `fluidFn` and magnetic field from a covariant vector potential A_i(x1, x2, x3) on edges:
   * √γ B^i = ε^{ijk} ∂_j A_k. Guarantees discrete ∇·(√γ B) = 0 to machine precision on all AMR levels.
   */
  initializeWithVectorPotential(
    fluidFn: (x1: number, x2: number, x3: number) => Omit<KerrFluidPrimitiveInput, 'b1' | 'b2' | 'b3'>,
    vectorPotentialFn: (x1: number, x2: number, x3: number) => readonly [number, number, number],
  ): void {
    const w = this.work[0]!, g = this.gScratch[0]!, u = this.pk

    for (let l = 0; l < this.levels.length; l++) {
      for (const patch of this.levels[l]!) {
        const {geom, metricCache, Q, P, Phi1, Phi2, Phi3} = patch
        const {ng, cells: [n1, n2, n3], dx: [dx1, dx2, dx3], totalCells} = geom
        const a1 = new Float64Array(totalCells)
        const a2 = new Float64Array(totalCells)
        const a3 = new Float64Array(totalCells)

        for (let i = ng; i <= ng + n1; i++) {
          for (let j = ng; j <= ng + n2; j++) {
            for (let k = ng; k <= ng + n3; k++) {
              const c = geom.cellIdx(i, j, k)
              if (i < ng + n1) a1[c] = vectorPotentialFn(geom.x1c[i]!, geom.x2f[j]!, geom.x3f[k]!)[0]
              if (j < ng + n2) a2[c] = vectorPotentialFn(geom.x1f[i]!, geom.x2c[j]!, geom.x3f[k]!)[1]
              if (k < ng + n3) a3[c] = vectorPotentialFn(geom.x1f[i]!, geom.x2f[j]!, geom.x3c[k]!)[2]
            }
          }
        }

        for (let i = ng; i <= ng + n1; i++) {
          for (let j = ng; j < ng + n2; j++) {
            for (let k = ng; k < ng + n3; k++) {
              const f = geom.f1Idx(i, j, k)
              Phi1[f] =
                (a3[geom.cellIdx(i, j + 1, k)]! - a3[geom.cellIdx(i, j, k)]!) / dx2
                - (a2[geom.cellIdx(i, j, k + 1)]! - a2[geom.cellIdx(i, j, k)]!) / dx3
            }
          }
        }
        for (let i = ng; i < ng + n1; i++) {
          for (let j = ng; j <= ng + n2; j++) {
            for (let k = ng; k < ng + n3; k++) {
              const f = geom.f2Idx(i, j, k)
              Phi2[f] =
                (a1[geom.cellIdx(i, j, k + 1)]! - a1[geom.cellIdx(i, j, k)]!) / dx3
                - (a3[geom.cellIdx(i + 1, j, k)]! - a3[geom.cellIdx(i, j, k)]!) / dx1
            }
          }
        }
        for (let i = ng; i < ng + n1; i++) {
          for (let j = ng; j < ng + n2; j++) {
            for (let k = ng; k <= ng + n3; k++) {
              const f = geom.f3Idx(i, j, k)
              Phi3[f] =
                (a2[geom.cellIdx(i + 1, j, k)]! - a2[geom.cellIdx(i, j, k)]!) / dx1
                - (a1[geom.cellIdx(i, j + 1, k)]! - a1[geom.cellIdx(i, j, k)]!) / dx2
            }
          }
        }

        syncCellMagneticFromFaces3D(Phi1, Phi2, Phi3, Q, geom)
        for (let i = ng; i < ng + n1; i++) {
          for (let j = ng; j < ng + n2; j++) {
            for (let k = ng; k < ng + n3; k++) {
              const c = geom.cellIdx(i, j, k)
              const sg = metricCache.cellSqrtGamma(c)
              const s = fluidFn(geom.x1c[i]!, geom.x2c[j]!, geom.x3c[k]!)
              const p: KerrFluidPrimitive = {
                rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
                b1: Q[5]![c]! / sg, b2: Q[6]![c]! / sg, b3: Q[7]![c]! / sg,
              }
              metricCache.readCellMetric(c, g, false)
              if (!evaluateKerrFluid(p, g, this.eos, w)) {
                throw new KerrFluidError('invalid-state', `Invalid initial state at (${geom.x1c[i]}, ${geom.x2c[j]}, ${geom.x3c[k]})`)
              }
              packConserved3D(w, p, g, u)
              for (let m = 0; m < NQ; m++) Q[m]![c] = sg * u[m]!
              P[0]![c] = p.rho; P[1]![c] = p.p
              P[2]![c] = p.v1; P[3]![c] = p.v2; P[4]![c] = p.v3
              P[5]![c] = p.b1; P[6]![c] = p.b2; P[7]![c] = p.b3
            }
          }
        }
      }
    }

    // Ensure coarse faces and edges across every coarse-fine interface match exact fine restrictions
    // by applying Stokes' theorem consistent edge-curl adjustment on coarse-fine interfaces.
    for (let l = this.levels.length - 2; l >= 0; l--) {
      const cPatches = this.levels[l]!
      const fPatches = this.levels[l + 1]!
      const iface = this.interfaces[l]!
      // Compute coarse-fine edge vector-potential curl discrepancy so uncovered coarse faces match fine edges too!
      for (const edge of iface.edges) {
        const cPatch = cPatches[edge.coarsePatchIndex]!
        const fPatch = fPatches[edge.finePatchIndex]!
        const [ie, je, ke] = edge.coarseEdge
        const [fi0, fj0, fk0] = edge.fineEdges[0]
        const [fi1, fj1, fk1] = edge.fineEdges[1]
        const cg = cPatch.geom, fg = fPatch.geom
        const cA = (ax: 0 | 1 | 2, i: number, j: number, k: number) => {
          const x1 = ax === 0 ? cg.x1c[i + cg.ng]! : cg.x1f[i + cg.ng]!
          const x2 = ax === 1 ? cg.x2c[j + cg.ng]! : cg.x2f[j + cg.ng]!
          const x3 = ax === 2 ? cg.x3c[k + cg.ng]! : cg.x3f[k + cg.ng]!
          return vectorPotentialFn(x1, x2, x3)[ax]
        }
        const fA = (ax: 0 | 1 | 2, i: number, j: number, k: number) => {
          const x1 = ax === 0 ? fg.x1c[i + fg.ng]! : fg.x1f[i + fg.ng]!
          const x2 = ax === 1 ? fg.x2c[j + fg.ng]! : fg.x2f[j + fg.ng]!
          const x3 = ax === 2 ? fg.x3c[k + fg.ng]! : fg.x3f[k + fg.ng]!
          return vectorPotentialFn(x1, x2, x3)[ax]
        }
        const coarseVal = cA(edge.edgeAxis, ie, je, ke)
        const fineAvg = 0.5 * (fA(edge.edgeAxis, fi0, fj0, fk0) + fA(edge.edgeAxis, fi1, fj1, fk1))
        const deltaA = fineAvg - coarseVal
        for (const ref of edge.coarseFaces) {
          if (ref.covered) continue
          const [fi, fj, fk] = ref.face
          // Note: Φ = ∇×A uses the exact opposite curl sign from ∂_t Φ = −∇×E!
          // Check: Φ1 = ∂2 A3 − ∂3 A2, whereas ∂t Φ1 = −∂2 E3 + ∂3 E2. So δΦ = −curlSign * δA / dx_perp!
          const dPhi = -ref.curlSign * deltaA / cg.dx[ref.denomAxis]!
          if (ref.axis === 0) cPatch.Phi1[cg.f1Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)]! += dPhi
          else if (ref.axis === 1) cPatch.Phi2[cg.f2Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)]! += dPhi
          else cPatch.Phi3[cg.f3Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)]! += dPhi
        }
      }
      for (const fPatch of fPatches) {
        for (const cPatch of cPatches) {
          restrictFaceFluxes3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.geom, fPatch.Phi1, fPatch.Phi2, fPatch.Phi3, fPatch.geom)
        }
      }
      for (const cPatch of cPatches) {
        this.syncPeriodicCoarseBoundaryFaces(cPatch)
        syncCellMagneticFromFaces3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.Q, cPatch.geom)
        // Re-pack Q[0..4] consistently with face-averaged cell B on uncovered coarse cells
        const {geom, metricCache, Q, P} = cPatch
        const {ng, cells: [n1, n2, n3]} = geom
        for (let i = 0; i < n1; i++) {
          for (let j = 0; j < n2; j++) {
            for (let k = 0; k < n3; k++) {
              const c = geom.cellIdx(i + ng, j + ng, k + ng)
              const sg = metricCache.cellSqrtGamma(c)
              const s = fluidFn(geom.x1c[i + ng]!, geom.x2c[j + ng]!, geom.x3c[k + ng]!)
              const p: KerrFluidPrimitive = {
                rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
                b1: Q[5]![c]! / sg, b2: Q[6]![c]! / sg, b3: Q[7]![c]! / sg,
              }
              metricCache.readCellMetric(c, g, false)
              evaluateKerrFluid(p, g, this.eos, w)
              packConserved3D(w, p, g, u)
              for (let m = 0; m < NQ; m++) Q[m]![c] = sg * u[m]!
              P[5]![c] = p.b1; P[6]![c] = p.b2; P[7]![c] = p.b3
            }
          }
        }
      }
      for (const fPatch of fPatches) {
        for (const cPatch of cPatches) {
          restrictFluidCells3D(cPatch.Q, cPatch.geom, fPatch.Q, fPatch.geom, NQ)
        }
      }
    }

    this.resetCounters()
  }

  private syncPeriodicCoarseBoundaryFaces(patch: MagneticAmrPatch3D): void {
    const {geom, Phi1, Phi2, Phi3} = patch
    const {ng, cells: [n1, n2, n3]} = geom
    if (patch.geom.level > 0) return
    if (this.periodic[0]) {
      for (let j = ng; j < ng + n2; j++) {
        for (let k = ng; k < ng + n3; k++) {
          const leftCov = patch.coveredMask[(0 * n2 + (j - ng)) * n3 + (k - ng)]!
          const rightCov = patch.coveredMask[((n1 - 1) * n2 + (j - ng)) * n3 + (k - ng)]!
          if (leftCov && !rightCov) Phi1[geom.f1Idx(ng + n1, j, k)] = Phi1[geom.f1Idx(ng, j, k)]!
          else if (rightCov && !leftCov) Phi1[geom.f1Idx(ng, j, k)] = Phi1[geom.f1Idx(ng + n1, j, k)]!
        }
      }
    }
    if (this.periodic[1]) {
      for (let i = ng; i < ng + n1; i++) {
        for (let k = ng; k < ng + n3; k++) {
          const leftCov = patch.coveredMask[((i - ng) * n2 + 0) * n3 + (k - ng)]!
          const rightCov = patch.coveredMask[((i - ng) * n2 + (n2 - 1)) * n3 + (k - ng)]!
          if (leftCov && !rightCov) Phi2[geom.f2Idx(i, ng + n2, k)] = Phi2[geom.f2Idx(i, ng, k)]!
          else if (rightCov && !leftCov) Phi2[geom.f2Idx(i, ng, k)] = Phi2[geom.f2Idx(i, ng + n2, k)]!
        }
      }
    }
    if (this.periodic[2]) {
      for (let i = ng; i < ng + n1; i++) {
        for (let j = ng; j < ng + n2; j++) {
          const leftCov = patch.coveredMask[((i - ng) * n2 + (j - ng)) * n3 + 0]!
          const rightCov = patch.coveredMask[((i - ng) * n2 + (j - ng)) * n3 + (n3 - 1)]!
          if (leftCov && !rightCov) Phi3[geom.f3Idx(i, j, ng + n3)] = Phi3[geom.f3Idx(i, j, ng)]!
          else if (rightCov && !leftCov) Phi3[geom.f3Idx(i, j, ng)] = Phi3[geom.f3Idx(i, j, ng + n3)]!
        }
      }
    }
  }

  private synchronizeCoarseFromFineAllLevels(): void {
    for (let l = this.levels.length - 2; l >= 0; l--) {
      const cPatches = this.levels[l]!
      const fPatches = this.levels[l + 1]!
      for (const fPatch of fPatches) {
        for (const cPatch of cPatches) {
          if (this.divergenceControl !== 'none') {
            restrictFaceFluxes3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.geom, fPatch.Phi1, fPatch.Phi2, fPatch.Phi3, fPatch.geom)
          }
          restrictFluidCells3D(cPatch.Q, cPatch.geom, fPatch.Q, fPatch.geom, this.divergenceControl === 'none' ? NV : NQ)
        }
      }
      for (const cPatch of cPatches) {
        if (this.divergenceControl !== 'none') {
          this.syncPeriodicCoarseBoundaryFaces(cPatch)
          syncCellMagneticFromFaces3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.Q, cPatch.geom)
        }
        recoverPatchPrimitives3D(cPatch.Q, cPatch.P, cPatch.geom, cPatch.metricCache, this.eos, {
          floors: this.floors,
          commit: false,
          coveredMask: cPatch.coveredMask,
        })
      }
    }
  }

  private resetCounters(): void {
    this.time = 0
    this.steps = 0
    this.lastDt = 0
    this.courant = 0
    this.floorCells = 0
    this.recoveryFailures = 0
    this.maxRecoveryIterations = 0
    this.refluxCount = 0
    this.curlCorrectionCount = 0
    this.boundaryNet.fill(0)
    this.geomSourceIntegral.fill(0)
    this.extSourceIntegral.fill(0)
    this.floorChange.fill(0)
    this.clock = new AmrSubcycleClock(this.maxLevel + 1)
    this.initialTotals = this.compositeTotalsArray()
  }

  private compositeTotalsArray(): Float64Array {
    const totals = new Float64Array(NV)
    for (let l = 0; l < this.levels.length; l++) {
      for (const patch of this.levels[l]!) {
        const pt = computeCellConservationTotals3D(patch.Q, patch.geom, patch.coveredMask)
        for (let m = 0; m < NQ; m++) totals[m]! += pt[m]!
      }
    }
    // Synchronized level-0 magnetic flux totals match exact plane flux balance
    const root = this.levels[0]![0]!
    const rt = computeCellConservationTotals3D(root.Q, root.geom)
    for (let m = NQ; m < NV; m++) totals[m] = rt[m]!
    return totals
  }

  private patchStableStep(patch: MagneticAmrPatch3D): number {
    const {geom, metricCache, P} = patch
    const {ng, cells: [n1, n2, n3], dx: [dx1, dx2, dx3]} = geom
    const w = this.work[0]!, g = this.gScratch[0]!, p = this.pc
    let maxRate = 0
    for (let i = ng; i < ng + n1; i++) {
      for (let j = ng; j < ng + n2; j++) {
        for (let k = ng; k < ng + n3; k++) {
          const c = geom.cellIdx(i, j, k)
          metricCache.readCellMetric(c, g, false)
          p.rho = P[0]![c]!; p.p = P[1]![c]!
          p.v1 = P[2]![c]!; p.v2 = P[3]![c]!; p.v3 = P[4]![c]!
          p.b1 = P[5]![c]!; p.b2 = P[6]![c]!; p.b3 = P[7]![c]!
          if (!evaluateKerrFluid(p, g, this.eos, w)) continue
          const v1 = wavespeedsFromWork3D(w, g, this.eos, p.p, 0)
          const v2 = wavespeedsFromWork3D(w, g, this.eos, p.p, 1)
          const v3 = wavespeedsFromWork3D(w, g, this.eos, p.p, 2)
          const rate =
            Math.max(Math.abs(v1.minus), Math.abs(v1.plus)) / dx1
            + Math.max(Math.abs(v2.minus), Math.abs(v2.plus)) / dx2
            + Math.max(Math.abs(v3.minus), Math.abs(v3.plus)) / dx3
          if (rate > maxRate) maxRate = rate
        }
      }
    }
    return maxRate > 0 ? this.cfl / maxRate : Infinity
  }

  /** CFL-stable step for `level` (defaults to root level 0, which automatically subcycles finer levels). */
  stableStep(level = 0): number {
    const patches = this.levels[level]
    if (!patches || patches.length === 0) return Infinity
    let minDt = Infinity
    for (const p of patches) minDt = Math.min(minDt, this.patchStableStep(p))
    return minDt
  }

  private fillDomainGhostFaces(patch: MagneticAmrPatch3D, phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {geom, metricCache} = patch
    const {ng, cells: [n1, n2, n3], nx1, nx2, nx3, box, baseCells, level} = geom
    const scale = 2 ** level
    const gN1 = baseCells[0] * scale, gN2 = baseCells[1] * scale, gN3 = baseCells[2] * scale
    const [b1, b2, b3] = this.bcs

    if (level === 0) {
      // Exact root domain ghost face fill (matches KerrFluid3D)
      for (let j = ng; j < ng + n2; j++) {
        for (let k = ng; k < ng + n3; k++) {
          for (let m = 0; m < ng; m++) {
            const iLo = m, iHi = ng + n1 + 1 + m
            if (b1.low.kind === 'periodic') {
              phi1[geom.f1Idx(iLo, j, k)] = phi1[geom.f1Idx(iLo + n1, j, k)]!
              phi1[geom.f1Idx(iHi, j, k)] = phi1[geom.f1Idx(iHi - n1, j, k)]!
            } else {
              phi1[geom.f1Idx(iLo, j, k)] = b1.low.kind === 'fixed'
                ? (b1.low.state(geom.x1f[iLo]!, geom.x2c[j]!, geom.x3c[k]!).b1 !== undefined
                  ? metricCache.f1Met[geom.f1Idx(ng, j, k) * AMR_METRIC_STRIDE + 10]! * b1.low.state(geom.x1f[iLo]!, geom.x2c[j]!, geom.x3c[k]!).b1!
                  : phi1[geom.f1Idx(ng, j, k)]!)
                : b1.low.kind === 'reflecting' ? -phi1[geom.f1Idx(2 * ng - iLo, j, k)]! : phi1[geom.f1Idx(ng, j, k)]!
              phi1[geom.f1Idx(iHi, j, k)] = b1.high.kind === 'fixed'
                ? (b1.high.state(geom.x1f[iHi]!, geom.x2c[j]!, geom.x3c[k]!).b1 !== undefined
                  ? metricCache.f1Met[geom.f1Idx(ng + n1, j, k) * AMR_METRIC_STRIDE + 10]! * b1.high.state(geom.x1f[iHi]!, geom.x2c[j]!, geom.x3c[k]!).b1!
                  : phi1[geom.f1Idx(ng + n1, j, k)]!)
                : b1.high.kind === 'reflecting' ? -phi1[geom.f1Idx(2 * (ng + n1) - iHi, j, k)]! : phi1[geom.f1Idx(ng + n1, j, k)]!
            }
          }
        }
      }
      for (let i = ng; i < ng + n1; i++) {
        for (let k = ng; k < ng + n3; k++) {
          for (let m = 0; m < ng; m++) {
            const jLo = m, jHi = ng + n2 + 1 + m
            if (b2.low.kind === 'periodic') {
              phi2[geom.f2Idx(i, jLo, k)] = phi2[geom.f2Idx(i, jLo + n2, k)]!
              phi2[geom.f2Idx(i, jHi, k)] = phi2[geom.f2Idx(i, jHi - n2, k)]!
            } else {
              phi2[geom.f2Idx(i, jLo, k)] = b2.low.kind === 'fixed'
                ? (b2.low.state(geom.x1c[i]!, geom.x2f[jLo]!, geom.x3c[k]!).b2 !== undefined
                  ? metricCache.f2Met[geom.f2Idx(i, ng, k) * AMR_METRIC_STRIDE + 10]! * b2.low.state(geom.x1c[i]!, geom.x2f[jLo]!, geom.x3c[k]!).b2!
                  : phi2[geom.f2Idx(i, ng, k)]!)
                : b2.low.kind === 'reflecting' ? -phi2[geom.f2Idx(i, 2 * ng - jLo, k)]! : phi2[geom.f2Idx(i, ng, k)]!
              phi2[geom.f2Idx(i, jHi, k)] = b2.high.kind === 'fixed'
                ? (b2.high.state(geom.x1c[i]!, geom.x2f[jHi]!, geom.x3c[k]!).b2 !== undefined
                  ? metricCache.f2Met[geom.f2Idx(i, ng + n2, k) * AMR_METRIC_STRIDE + 10]! * b2.high.state(geom.x1c[i]!, geom.x2f[jHi]!, geom.x3c[k]!).b2!
                  : phi2[geom.f2Idx(i, ng + n2, k)]!)
                : b2.high.kind === 'reflecting' ? -phi2[geom.f2Idx(i, 2 * (ng + n2) - jHi, k)]! : phi2[geom.f2Idx(i, ng + n2, k)]!
            }
          }
        }
      }
      for (let i = ng; i < ng + n1; i++) {
        for (let j = ng; j < ng + n2; j++) {
          for (let m = 0; m < ng; m++) {
            const kLo = m, kHi = ng + n3 + 1 + m
            if (b3.low.kind === 'periodic') {
              phi3[geom.f3Idx(i, j, kLo)] = phi3[geom.f3Idx(i, j, kLo + n3)]!
              phi3[geom.f3Idx(i, j, kHi)] = phi3[geom.f3Idx(i, j, kHi - n3)]!
            } else {
              phi3[geom.f3Idx(i, j, kLo)] = b3.low.kind === 'fixed'
                ? (b3.low.state(geom.x1c[i]!, geom.x2c[j]!, geom.x3f[kLo]!).b3 !== undefined
                  ? metricCache.f3Met[geom.f3Idx(i, j, ng) * AMR_METRIC_STRIDE + 10]! * b3.low.state(geom.x1c[i]!, geom.x2c[j]!, geom.x3f[kLo]!).b3!
                  : phi3[geom.f3Idx(i, j, ng)]!)
                : b3.low.kind === 'reflecting' ? -phi3[geom.f3Idx(i, j, 2 * ng - kLo)]! : phi3[geom.f3Idx(i, j, ng)]!
              phi3[geom.f3Idx(i, j, kHi)] = b3.high.kind === 'fixed'
                ? (b3.high.state(geom.x1c[i]!, geom.x2c[j]!, geom.x3f[kHi]!).b3 !== undefined
                  ? metricCache.f3Met[geom.f3Idx(i, j, ng + n3) * AMR_METRIC_STRIDE + 10]! * b3.high.state(geom.x1c[i]!, geom.x2c[j]!, geom.x3f[kHi]!).b3!
                  : phi3[geom.f3Idx(i, j, ng + n3)]!)
                : b3.high.kind === 'reflecting' ? -phi3[geom.f3Idx(i, j, 2 * (ng + n3) - kHi)]! : phi3[geom.f3Idx(i, j, ng + n3)]!
            }
          }
        }
      }
      // Transverse sweeps for root patch
      for (let i = 0; i <= nx1; i++) {
        for (let k = ng; k < ng + n3; k++) {
          for (let m = 0; m < ng; m++) {
            const jLo = m, jHi = ng + n2 + m
            if (b2.low.kind === 'periodic') {
              phi1[geom.f1Idx(i, jLo, k)] = phi1[geom.f1Idx(i, jLo + n2, k)]!
              phi1[geom.f1Idx(i, jHi, k)] = phi1[geom.f1Idx(i, jHi - n2, k)]!
            } else {
              phi1[geom.f1Idx(i, jLo, k)] = phi1[geom.f1Idx(i, ng, k)]!
              phi1[geom.f1Idx(i, jHi, k)] = phi1[geom.f1Idx(i, ng + n2 - 1, k)]!
            }
          }
        }
        for (let j = 0; j < nx2; j++) {
          for (let m = 0; m < ng; m++) {
            const kLo = m, kHi = ng + n3 + m
            if (b3.low.kind === 'periodic') {
              phi1[geom.f1Idx(i, j, kLo)] = phi1[geom.f1Idx(i, j, kLo + n3)]!
              phi1[geom.f1Idx(i, j, kHi)] = phi1[geom.f1Idx(i, j, kHi - n3)]!
            } else {
              phi1[geom.f1Idx(i, j, kLo)] = phi1[geom.f1Idx(i, j, ng)]!
              phi1[geom.f1Idx(i, j, kHi)] = phi1[geom.f1Idx(i, j, ng + n3 - 1)]!
            }
          }
        }
      }
      for (let j = 0; j <= nx2; j++) {
        for (let k = ng; k < ng + n3; k++) {
          for (let m = 0; m < ng; m++) {
            const iLo = m, iHi = ng + n1 + m
            if (b1.low.kind === 'periodic') {
              phi2[geom.f2Idx(iLo, j, k)] = phi2[geom.f2Idx(iLo + n1, j, k)]!
              phi2[geom.f2Idx(iHi, j, k)] = phi2[geom.f2Idx(iHi - n1, j, k)]!
            } else {
              phi2[geom.f2Idx(iLo, j, k)] = phi2[geom.f2Idx(ng, j, k)]!
              phi2[geom.f2Idx(iHi, j, k)] = phi2[geom.f2Idx(ng + n1 - 1, j, k)]!
            }
          }
        }
        for (let i = 0; i < nx1; i++) {
          for (let m = 0; m < ng; m++) {
            const kLo = m, kHi = ng + n3 + m
            if (b3.low.kind === 'periodic') {
              phi2[geom.f2Idx(i, j, kLo)] = phi2[geom.f2Idx(i, j, kLo + n3)]!
              phi2[geom.f2Idx(i, j, kHi)] = phi2[geom.f2Idx(i, j, kHi - n3)]!
            } else {
              phi2[geom.f2Idx(i, j, kLo)] = phi2[geom.f2Idx(i, j, ng)]!
              phi2[geom.f2Idx(i, j, kHi)] = phi2[geom.f2Idx(i, j, ng + n3 - 1)]!
            }
          }
        }
      }
      for (let k = 0; k <= nx3; k++) {
        for (let j = ng; j < ng + n2; j++) {
          for (let m = 0; m < ng; m++) {
            const iLo = m, iHi = ng + n1 + m
            if (b1.low.kind === 'periodic') {
              phi3[geom.f3Idx(iLo, j, k)] = phi3[geom.f3Idx(iLo + n1, j, k)]!
              phi3[geom.f3Idx(iHi, j, k)] = phi3[geom.f3Idx(iHi - n1, j, k)]!
            } else {
              phi3[geom.f3Idx(iLo, j, k)] = phi3[geom.f3Idx(ng, j, k)]!
              phi3[geom.f3Idx(iHi, j, k)] = phi3[geom.f3Idx(ng + n1 - 1, j, k)]!
            }
          }
        }
        for (let i = 0; i < nx1; i++) {
          for (let m = 0; m < ng; m++) {
            const jLo = m, jHi = ng + n2 + m
            if (b2.low.kind === 'periodic') {
              phi3[geom.f3Idx(i, jLo, k)] = phi3[geom.f3Idx(i, jLo + n2, k)]!
              phi3[geom.f3Idx(i, jHi, k)] = phi3[geom.f3Idx(i, jHi - n2, k)]!
            } else {
              phi3[geom.f3Idx(i, jLo, k)] = phi3[geom.f3Idx(i, ng, k)]!
              phi3[geom.f3Idx(i, jHi, k)] = phi3[geom.f3Idx(i, ng + n2 - 1, k)]!
            }
          }
        }
      }
      return
    }

    // Fine patch: extrapolate non-periodic faces lying outside [0, gN_d]
    if (!this.periodic[0]) {
      if (box.i0 === 0) {
        for (let i = 0; i < ng; i++) {
          for (let j = 0; j < nx2; j++) for (let k = 0; k < nx3; k++) {
            phi1[geom.f1Idx(i, j, k)] = b1.low.kind === 'reflecting' ? -phi1[geom.f1Idx(2 * ng - i, j, k)]! : phi1[geom.f1Idx(ng, j, k)]!
          }
          for (let j = 0; j <= nx2; j++) for (let k = 0; k < nx3; k++) {
            phi2[geom.f2Idx(i, j, k)] = phi2[geom.f2Idx(ng, j, k)]!
          }
          for (let j = 0; j < nx2; j++) for (let k = 0; k <= nx3; k++) {
            phi3[geom.f3Idx(i, j, k)] = phi3[geom.f3Idx(ng, j, k)]!
          }
        }
      }
      if (box.i1 === gN1) {
        for (let m = 0; m < ng; m++) {
          const iF = ng + n1 + 1 + m, iC = ng + n1 + m
          for (let j = 0; j < nx2; j++) for (let k = 0; k < nx3; k++) {
            phi1[geom.f1Idx(iF, j, k)] = b1.high.kind === 'reflecting' ? -phi1[geom.f1Idx(2 * (ng + n1) - iF, j, k)]! : phi1[geom.f1Idx(ng + n1, j, k)]!
          }
          for (let j = 0; j <= nx2; j++) for (let k = 0; k < nx3; k++) {
            phi2[geom.f2Idx(iC, j, k)] = phi2[geom.f2Idx(ng + n1 - 1, j, k)]!
          }
          for (let j = 0; j < nx2; j++) for (let k = 0; k <= nx3; k++) {
            phi3[geom.f3Idx(iC, j, k)] = phi3[geom.f3Idx(ng + n1 - 1, j, k)]!
          }
        }
      }
    }
    if (!this.periodic[1]) {
      if (box.j0 === 0) {
        for (let j = 0; j < ng; j++) {
          for (let i = 0; i < nx1; i++) for (let k = 0; k < nx3; k++) {
            phi2[geom.f2Idx(i, j, k)] = b2.low.kind === 'reflecting' ? -phi2[geom.f2Idx(i, 2 * ng - j, k)]! : phi2[geom.f2Idx(i, ng, k)]!
          }
          for (let i = 0; i <= nx1; i++) for (let k = 0; k < nx3; k++) {
            phi1[geom.f1Idx(i, j, k)] = phi1[geom.f1Idx(i, ng, k)]!
          }
          for (let i = 0; i < nx1; i++) for (let k = 0; k <= nx3; k++) {
            phi3[geom.f3Idx(i, j, k)] = phi3[geom.f3Idx(i, ng, k)]!
          }
        }
      }
      if (box.j1 === gN2) {
        for (let m = 0; m < ng; m++) {
          const jF = ng + n2 + 1 + m, jC = ng + n2 + m
          for (let i = 0; i < nx1; i++) for (let k = 0; k < nx3; k++) {
            phi2[geom.f2Idx(i, jF, k)] = b2.high.kind === 'reflecting' ? -phi2[geom.f2Idx(i, 2 * (ng + n2) - jF, k)]! : phi2[geom.f2Idx(i, ng + n2, k)]!
          }
          for (let i = 0; i <= nx1; i++) for (let k = 0; k < nx3; k++) {
            phi1[geom.f1Idx(i, jC, k)] = phi1[geom.f1Idx(i, ng + n2 - 1, k)]!
          }
          for (let i = 0; i < nx1; i++) for (let k = 0; k <= nx3; k++) {
            phi3[geom.f3Idx(i, jC, k)] = phi3[geom.f3Idx(i, ng + n2 - 1, k)]!
          }
        }
      }
    }
    if (!this.periodic[2]) {
      if (box.k0 === 0) {
        for (let k = 0; k < ng; k++) {
          for (let i = 0; i < nx1; i++) for (let j = 0; j < nx2; j++) {
            phi3[geom.f3Idx(i, j, k)] = b3.low.kind === 'reflecting' ? -phi3[geom.f3Idx(i, j, 2 * ng - k)]! : phi3[geom.f3Idx(i, j, ng)]!
          }
          for (let i = 0; i <= nx1; i++) for (let j = 0; j < nx2; j++) {
            phi1[geom.f1Idx(i, j, k)] = phi1[geom.f1Idx(i, j, ng)]!
          }
          for (let i = 0; i < nx1; i++) for (let j = 0; j <= nx2; j++) {
            phi2[geom.f2Idx(i, j, k)] = phi2[geom.f2Idx(i, j, ng)]!
          }
        }
      }
      if (box.k1 === gN3) {
        for (let m = 0; m < ng; m++) {
          const kF = ng + n3 + 1 + m, kC = ng + n3 + m
          for (let i = 0; i < nx1; i++) for (let j = 0; j < nx2; j++) {
            phi3[geom.f3Idx(i, j, kF)] = b3.high.kind === 'reflecting' ? -phi3[geom.f3Idx(i, j, 2 * (ng + n3) - kF)]! : phi3[geom.f3Idx(i, j, ng + n3)]!
          }
          for (let i = 0; i <= nx1; i++) for (let j = 0; j < nx2; j++) {
            phi1[geom.f1Idx(i, j, kC)] = phi1[geom.f1Idx(i, j, ng + n3 - 1)]!
          }
          for (let i = 0; i < nx1; i++) for (let j = 0; j <= nx2; j++) {
            phi2[geom.f2Idx(i, j, kC)] = phi2[geom.f2Idx(i, j, ng + n3 - 1)]!
          }
        }
      }
    }
  }

  private fillDomainGhostPrimitives(patch: MagneticAmrPatch3D): void {
    const {geom, P} = patch
    const {ng, cells: [n1, n2, n3], nx1, nx2, nx3, box, baseCells, level} = geom
    const scale = 2 ** level
    const gN1 = baseCells[0] * scale, gN2 = baseCells[1] * scale, gN3 = baseCells[2] * scale
    const [b1, b2, b3] = this.bcs

    const applyFixed = (c: number, i: number, j: number, k: number, bc: Extract<KerrFluidBoundary, {kind: 'fixed'}>, srcCell: number) => {
      const s = bc.state(geom.x1c[i]!, geom.x2c[j]!, geom.x3c[k]!)
      P[0]![c] = s.rho; P[1]![c] = s.p; P[2]![c] = s.v1; P[3]![c] = s.v2; P[4]![c] = s.v3
      P[5]![c] = s.b1 ?? P[5]![srcCell]!
      P[6]![c] = s.b2 ?? P[6]![srcCell]!
      P[7]![c] = s.b3 ?? P[7]![srcCell]!
    }

    if (level === 0 || box.i0 === 0 || box.i1 === gN1) {
      for (let j = 0; j < nx2; j++) {
        for (let k = 0; k < nx3; k++) {
          for (let m = 0; m < ng; m++) {
            const iLo = m, iHi = ng + n1 + m
            if (level === 0 && b1.low.kind === 'periodic') {
              const cLo = geom.cellIdx(iLo, j, k), cHi = geom.cellIdx(iHi, j, k)
              const sLo = geom.cellIdx(iLo + n1, j, k), sHi = geom.cellIdx(iHi - n1, j, k)
              for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
            } else {
              if ((level === 0 || box.i0 === 0) && b1.low.kind !== 'periodic') {
                const cLo = geom.cellIdx(iLo, j, k), sLo = geom.cellIdx(ng, j, k)
                if (b1.low.kind === 'fixed') applyFixed(cLo, iLo, j, k, b1.low, sLo)
                else if (b1.low.kind === 'reflecting') {
                  const mir = geom.cellIdx(2 * ng - 1 - iLo, j, k)
                  for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
                }
              }
              if ((level === 0 || box.i1 === gN1) && b1.high.kind !== 'periodic') {
                const cHi = geom.cellIdx(iHi, j, k), sHi = geom.cellIdx(ng + n1 - 1, j, k)
                if (b1.high.kind === 'fixed') applyFixed(cHi, iHi, j, k, b1.high, sHi)
                else if (b1.high.kind === 'reflecting') {
                  const mir = geom.cellIdx(2 * (ng + n1) - 1 - iHi, j, k)
                  for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
                }
              }
            }
          }
        }
      }
    }

    if (level === 0 || box.j0 === 0 || box.j1 === gN2) {
      for (let i = 0; i < nx1; i++) {
        for (let k = 0; k < nx3; k++) {
          for (let m = 0; m < ng; m++) {
            const jLo = m, jHi = ng + n2 + m
            if (level === 0 && b2.low.kind === 'periodic') {
              const cLo = geom.cellIdx(i, jLo, k), cHi = geom.cellIdx(i, jHi, k)
              const sLo = geom.cellIdx(i, jLo + n2, k), sHi = geom.cellIdx(i, jHi - n2, k)
              for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
            } else {
              if ((level === 0 || box.j0 === 0) && b2.low.kind !== 'periodic') {
                const cLo = geom.cellIdx(i, jLo, k), sLo = geom.cellIdx(i, ng, k)
                if (b2.low.kind === 'fixed') applyFixed(cLo, i, jLo, k, b2.low, sLo)
                else if (b2.low.kind === 'reflecting') {
                  const mir = geom.cellIdx(i, 2 * ng - 1 - jLo, k)
                  for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
                }
              }
              if ((level === 0 || box.j1 === gN2) && b2.high.kind !== 'periodic') {
                const cHi = geom.cellIdx(i, jHi, k), sHi = geom.cellIdx(i, ng + n2 - 1, k)
                if (b2.high.kind === 'fixed') applyFixed(cHi, i, jHi, k, b2.high, sHi)
                else if (b2.high.kind === 'reflecting') {
                  const mir = geom.cellIdx(i, 2 * (ng + n2) - 1 - jHi, k)
                  for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
                }
              }
            }
          }
        }
      }
    }

    if (level === 0 || box.k0 === 0 || box.k1 === gN3) {
      for (let i = 0; i < nx1; i++) {
        for (let j = 0; j < nx2; j++) {
          for (let m = 0; m < ng; m++) {
            const kLo = m, kHi = ng + n3 + m
            if (level === 0 && b3.low.kind === 'periodic') {
              const cLo = geom.cellIdx(i, j, kLo), cHi = geom.cellIdx(i, j, kHi)
              const sLo = geom.cellIdx(i, j, kLo + n3), sHi = geom.cellIdx(i, j, kHi - n3)
              for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
            } else {
              if ((level === 0 || box.k0 === 0) && b3.low.kind !== 'periodic') {
                const cLo = geom.cellIdx(i, j, kLo), sLo = geom.cellIdx(i, j, ng)
                if (b3.low.kind === 'fixed') applyFixed(cLo, i, j, kLo, b3.low, sLo)
                else if (b3.low.kind === 'reflecting') {
                  const mir = geom.cellIdx(i, j, 2 * ng - 1 - kLo)
                  for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
                }
              }
              if ((level === 0 || box.k1 === gN3) && b3.high.kind !== 'periodic') {
                const cHi = geom.cellIdx(i, j, kHi), sHi = geom.cellIdx(i, j, ng + n3 - 1)
                if (b3.high.kind === 'fixed') applyFixed(cHi, i, j, kHi, b3.high, sHi)
                else if (b3.high.kind === 'reflecting') {
                  const mir = geom.cellIdx(i, j, 2 * (ng + n3) - 1 - kHi)
                  for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
                } else {
                  for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
                }
              }
            }
          }
        }
      }
    }
  }

  private copySiblingGhosts(
    level: number,
    patch: MagneticAmrPatch3D,
    patchQ: Float64Array[],
    patchPhi1: Float64Array,
    patchPhi2: Float64Array,
    patchPhi3: Float64Array,
    levelQ: readonly (readonly Float64Array[])[],
    levelPhi1: readonly Float64Array[],
    levelPhi2: readonly Float64Array[],
    levelPhi3: readonly Float64Array[],
  ): void {
    const patches = this.levels[level]!
    if (patches.length <= 1 && !this.periodic.some(Boolean)) return
    const {geom} = patch
    const {ng, nx1, nx2, nx3, cells: [n1, n2, n3], box, baseCells} = geom
    const scale = 2 ** level
    const gN1 = baseCells[0] * scale, gN2 = baseCells[1] * scale, gN3 = baseCells[2] * scale

    const wrap = (v: number, n: number, per: boolean): number | null => {
      if (v >= 0 && v < n) return v
      if (!per) return null
      return ((v % n) + n) % n
    }

    for (let sIdx = 0; sIdx < patches.length; sIdx++) {
      const sib = patches[sIdx]!
      const sg = sib.geom
      const sBox = sg.box
      const sQ = levelQ[sIdx]!
      const sP1 = levelPhi1[sIdx]!, sP2 = levelPhi2[sIdx]!, sP3 = levelPhi3[sIdx]!

      for (let i = 0; i < nx1; i++) {
        const inI = i >= ng && i < ng + n1
        const gi = wrap(box.i0 + i - ng, gN1, this.periodic[0])
        if (gi === null || gi < sBox.i0 || gi >= sBox.i1) continue
        const si = gi - sBox.i0 + sg.ng
        for (let j = 0; j < nx2; j++) {
          const inJ = j >= ng && j < ng + n2
          const gj = wrap(box.j0 + j - ng, gN2, this.periodic[1])
          if (gj === null || gj < sBox.j0 || gj >= sBox.j1) continue
          const sj = gj - sBox.j0 + sg.ng
          for (let k = 0; k < nx3; k++) {
            const inK = k >= ng && k < ng + n3
            if (inI && inJ && inK) continue
            const gk = wrap(box.k0 + k - ng, gN3, this.periodic[2])
            if (gk === null || gk < sBox.k0 || gk >= sBox.k1) continue
            const sk = gk - sBox.k0 + sg.ng
            const dst = geom.cellIdx(i, j, k), src = sg.cellIdx(si, sj, sk)
            for (let m = 0; m < NV; m++) patchQ[m]![dst] = sQ[m]![src]!
            if (this.divergenceControl !== 'none') {
              patchPhi1[geom.f1Idx(i, j, k)] = sP1[sg.f1Idx(si, sj, sk)]!
              patchPhi1[geom.f1Idx(i + 1, j, k)] = sP1[sg.f1Idx(si + 1, sj, sk)]!
              patchPhi2[geom.f2Idx(i, j, k)] = sP2[sg.f2Idx(si, sj, sk)]!
              patchPhi2[geom.f2Idx(i, j + 1, k)] = sP2[sg.f2Idx(si, sj + 1, sk)]!
              patchPhi3[geom.f3Idx(i, j, k)] = sP3[sg.f3Idx(si, sj, sk)]!
              patchPhi3[geom.f3Idx(i, j, k + 1)] = sP3[sg.f3Idx(si, sj, sk + 1)]!
            }
          }
        }
      }
    }
  }

  private preparePatchGhostAndPrimitives(
    level: number,
    patchIdx: number,
    q: Float64Array[],
    phi1: Float64Array,
    phi2: Float64Array,
    phi3: Float64Array,
    levelQ: readonly (readonly Float64Array[])[],
    levelPhi1: readonly Float64Array[],
    levelPhi2: readonly Float64Array[],
    levelPhi3: readonly Float64Array[],
    parentTheta: number,
  ): void {
    const patch = this.levels[level]![patchIdx]!
    const {geom, metricCache, P} = patch

    if (level > 0) {
      // Interpolate parent level states at `parentTheta`
      const parentPatches = this.levels[level - 1]!
      for (const pp of parentPatches) {
        interpolateConservedInTime3D(pp.startQ, pp.Q, parentTheta, pp.interpQ, this.divergenceControl === 'none' ? NV : NQ)
        if (this.divergenceControl !== 'none') {
          interpolateFacesInTime3D(
            pp.startPhi1, pp.startPhi2, pp.startPhi3,
            pp.Phi1, pp.Phi2, pp.Phi3,
            parentTheta,
            pp.interpPhi1, pp.interpPhi2, pp.interpPhi3,
          )
        }
      }
      for (const pp of parentPatches) {
        if (this.divergenceControl !== 'none') {
          prolongateStaggeredPatch3D(
            pp.interpPhi1, pp.interpPhi2, pp.interpPhi3, pp.geom,
            phi1, phi2, phi3, geom,
            {slopeMode: this.reconstruction, preserveFineInterior: true, includeGhostParents: true},
          )
        }
        prolongateFluidCells3D(pp.interpQ, pp.geom, q, geom, {
          slopeMode: this.reconstruction,
          numVars: this.divergenceControl === 'none' ? NV : NQ,
          targetFineRange: {i0: 0, i1: geom.nx1, j0: 0, j1: geom.nx2, k0: 0, k1: geom.nx3},
          skipFineInterior: true,
        })
      }
      this.copySiblingGhosts(level, patch, q, phi1, phi2, phi3, levelQ, levelPhi1, levelPhi2, levelPhi3)
      if (this.divergenceControl !== 'none') {
        this.fillDomainGhostFaces(patch, phi1, phi2, phi3)
        // Sync all cells (including ghosts) from staggered faces
        const {nx1, nx2, nx3} = geom
        for (let i = 0; i < nx1; i++) {
          for (let j = 0; j < nx2; j++) {
            for (let k = 0; k < nx3; k++) {
              const c = geom.cellIdx(i, j, k)
              q[5]![c] = 0.5 * (phi1[geom.f1Idx(i, j, k)]! + phi1[geom.f1Idx(i + 1, j, k)]!)
              q[6]![c] = 0.5 * (phi2[geom.f2Idx(i, j, k)]! + phi2[geom.f2Idx(i, j + 1, k)]!)
              q[7]![c] = 0.5 * (phi3[geom.f3Idx(i, j, k)]! + phi3[geom.f3Idx(i, j, k + 1)]!)
            }
          }
        }
      }

      // Recover primitives on interior AND inside-domain ghost cells
      const g = this.gScratch[0]!, u = this.cc, prim = this.pc
      const {ng, cells: [n1, n2, n3], nx1, nx2, nx3, box, baseCells} = geom
      const scale = 2 ** level
      const gN1 = baseCells[0] * scale, gN2 = baseCells[1] * scale, gN3 = baseCells[2] * scale

      for (let i = 0; i < nx1; i++) {
        const gi = box.i0 + i - ng
        const outI = !this.periodic[0] && (gi < 0 || gi >= gN1)
        for (let j = 0; j < nx2; j++) {
          const gj = box.j0 + j - ng
          const outJ = !this.periodic[1] && (gj < 0 || gj >= gN2)
          for (let k = 0; k < nx3; k++) {
            const gk = box.k0 + k - ng
            const outK = !this.periodic[2] && (gk < 0 || gk >= gN3)
            if (outI || outJ || outK) continue
            const c = geom.cellIdx(i, j, k), sg = metricCache.cellSqrtGamma(c)
            metricCache.readCellMetric(c, g, false)
            u.D = q[0]![c]! / sg; u.s1 = q[1]![c]! / sg; u.s2 = q[2]![c]! / sg; u.s3 = q[3]![c]! / sg
            u.e = q[4]![c]! / sg; u.b1 = q[5]![c]! / sg; u.b2 = q[6]![c]! / sg; u.b3 = q[7]![c]! / sg
            const r = recoverPrimitive3DInto(u, g, this.eos, prim)
            if (r.ok) {
              P[0]![c] = prim.rho; P[1]![c] = prim.p
              P[2]![c] = prim.v1; P[3]![c] = prim.v2; P[4]![c] = prim.v3
              P[5]![c] = prim.b1; P[6]![c] = prim.b2; P[7]![c] = prim.b3
            } else if (this.floors) {
              P[0]![c] = this.floors.density; P[1]![c] = this.floors.pressure
              P[2]![c] = 0; P[3]![c] = 0; P[4]![c] = 0
              P[5]![c] = u.b1; P[6]![c] = u.b2; P[7]![c] = u.b3
            } else {
              const inInt = i >= ng && i < ng + n1 && j >= ng && j < ng + n2 && k >= ng && k < ng + n3
              if (inInt) {
                throw new KerrFluidError('recovery-failed', `Primitive recovery failed on level ${level} at (${i - ng}, ${j - ng}, ${k - ng})`)
              }
              const ci = Math.min(Math.max(i, ng), ng + n1 - 1)
              const cj = Math.min(Math.max(j, ng), ng + n2 - 1)
              const ck = Math.min(Math.max(k, ng), ng + n3 - 1)
              const sc = geom.cellIdx(ci, cj, ck)
              for (let m = 0; m < NV; m++) P[m]![c] = P[m]![sc]!
            }
          }
        }
      }
      this.fillDomainGhostPrimitives(patch)
    } else {
      if (this.divergenceControl !== 'none') {
        this.fillDomainGhostFaces(patch, phi1, phi2, phi3)
        syncCellMagneticFromFaces3D(phi1, phi2, phi3, q, geom)
      }
      recoverPatchPrimitives3D(q, P, geom, metricCache, this.eos, {
        floors: this.floors,
        commit: false,
        coveredMask: patch.coveredMask,
      })
      this.fillDomainGhostPrimitives(patch)
    }

    for (let c = 0; c < geom.totalCells; c++) {
      const m = c * AMR_METRIC_STRIDE, a = metricCache.cellMet[m]!
      patch.vc1[c] = a * P[2]![c]! - metricCache.cellMet[m + 1]!
      patch.vc2[c] = a * P[3]![c]! - metricCache.cellMet[m + 2]!
      patch.vc3[c] = a * P[4]![c]! - metricCache.cellMet[m + 3]!
    }
  }

  private fillPrimitiveStruct(patch: MagneticAmrPatch3D, i: number, j: number, k: number, step: number, sign: number, out: KerrFluidPrimitive): void {
    const c = patch.geom.cellIdx(i, j, k), P = patch.P, mode = this.reconstruction
    const rec = (arr: Float64Array) =>
      sign === 0 ? arr[c]! : arr[c]! + sign * 0.5 * amrSlope(mode, arr[c - step]!, arr[c]!, arr[c + step]!)
    out.rho = rec(P[0]!); out.p = rec(P[1]!)
    out.v1 = rec(P[2]!); out.v2 = rec(P[3]!); out.v3 = rec(P[4]!)
    out.b1 = rec(P[5]!); out.b2 = rec(P[6]!); out.b3 = rec(P[7]!)
  }

  private computeFaceFlux(
    patch: MagneticAmrPatch3D,
    dir: 0 | 1 | 2,
    iL: number, jL: number, kL: number,
    iR: number, jR: number, kR: number,
    step: number,
    fMet: Float64Array,
    fIdx: number,
    normalPhi: number,
    outFlux: Float64Array,
    outSL: Float64Array,
    outSR: Float64Array,
  ): void {
    const g = this.gScratch[0]!, [wl, wr] = this.work as [KerrFluidWork, KerrFluidWork]
    readAmrMetric(fMet, fIdx * AMR_METRIC_STRIDE, g)
    const sg = fMet[fIdx * AMR_METRIC_STRIDE + 10]!
    const pl = this.pl, pr = this.pr

    this.fillPrimitiveStruct(patch, iL, jL, kL, step, 1, pl)
    this.fillPrimitiveStruct(patch, iR, jR, kR, step, -1, pr)
    if (this.divergenceControl !== 'none') {
      const bn = normalPhi / sg
      if (dir === 0) { pl.b1 = bn; pr.b1 = bn }
      else if (dir === 1) { pl.b2 = bn; pr.b2 = bn }
      else { pl.b3 = bn; pr.b3 = bn }
    }

    if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
      this.fillPrimitiveStruct(patch, iL, jL, kL, step, 0, pl)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pl.b1 = bn; else if (dir === 1) pl.b2 = bn; else pl.b3 = bn
      }
      if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
        throw new KerrFluidError('invalid-state', `Unphysical left state at face dir=${dir}`)
      }
    }
    if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
      this.fillPrimitiveStruct(patch, iR, jR, kR, step, 0, pr)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pr.b1 = bn; else if (dir === 1) pr.b2 = bn; else pr.b3 = bn
      }
      if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
        throw new KerrFluidError('invalid-state', `Unphysical right state at face dir=${dir}`)
      }
    }

    packConserved3D(wl, pl, g, this.uL)
    packConserved3D(wr, pr, g, this.uR)
    packFlux3D(wl, pl, g, dir, this.fL)
    packFlux3D(wr, pr, g, dir, this.fR)

    const vl = wavespeedsFromWork3D(wl, g, this.eos, pl.p, dir)
    const vr = wavespeedsFromWork3D(wr, g, this.eos, pr.p, dir)
    const sL = Math.min(vl.minus, vr.minus), sR = Math.max(vl.plus, vr.plus)
    outSL[fIdx] = sL; outSR[fIdx] = sR
    hllFluxAmr(this.riemann, sL, sR, this.uL, this.uR, this.fL, this.fR, sg, outFlux, fIdx * NV)
  }

  private computePatchEmfs(patch: MagneticAmrPatch3D, phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {geom, f1Flux, f2Flux, f3Flux, f1SL, f1SR, f2SL, f2SR, f3SL, f3SR, emf1, emf2, emf3, vc1, vc2, vc3} = patch
    const {ng, cells: [n1, n2, n3], nx2, nx3} = geom

    if (this.divergenceControl === 'flux-ct') {
      for (let i = ng; i <= ng + n1; i++) {
        for (let j = ng; j <= ng + n2; j++) {
          for (let k = ng; k < ng + n3; k++) {
            emf3[geom.cellIdx(i, j, k)] = 0.25 * (
              -f1Flux[geom.f1Idx(i, j - 1, k) * NV + 6]! - f1Flux[geom.f1Idx(i, j, k) * NV + 6]!
              + f2Flux[geom.f2Idx(i - 1, j, k) * NV + 5]! + f2Flux[geom.f2Idx(i, j, k) * NV + 5]!
            )
          }
        }
      }
      for (let i = ng; i <= ng + n1; i++) {
        for (let j = ng; j < ng + n2; j++) {
          for (let k = ng; k <= ng + n3; k++) {
            emf2[geom.cellIdx(i, j, k)] = 0.25 * (
              f1Flux[geom.f1Idx(i, j, k - 1) * NV + 7]! + f1Flux[geom.f1Idx(i, j, k) * NV + 7]!
              - f3Flux[geom.f3Idx(i - 1, j, k) * NV + 5]! - f3Flux[geom.f3Idx(i, j, k) * NV + 5]!
            )
          }
        }
      }
      for (let i = ng; i < ng + n1; i++) {
        for (let j = ng; j <= ng + n2; j++) {
          for (let k = ng; k <= ng + n3; k++) {
            emf1[geom.cellIdx(i, j, k)] = 0.25 * (
              -f2Flux[geom.f2Idx(i, j, k - 1) * NV + 7]! - f2Flux[geom.f2Idx(i, j, k) * NV + 7]!
              + f3Flux[geom.f3Idx(i, j - 1, k) * NV + 6]! + f3Flux[geom.f3Idx(i, j, k) * NV + 6]!
            )
          }
        }
      }
      return
    }

    const mode = this.reconstruction
    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    const f1s2 = nx3, f1s3 = 1
    const f2s1 = (nx2 + 1) * nx3, f2s3 = 1
    const f3s1 = nx2 * (nx3 + 1), f3s2 = nx3 + 1

    const uct = (
      ap: number, am: number, bp: number, bm: number,
      baD: number, baU: number, bbL: number, bbR: number,
      vaSW: number, vbSW: number, vaSE: number, vbSE: number,
      vaNW: number, vbNW: number, vaNE: number, vbNE: number,
    ) => {
      const da = ap + am, db = bp + bm
      if (!(da > 0 && db > 0)) return 0
      const eSW = baD * vbSW - bbL * vaSW
      const eSE = baD * vbSE - bbR * vaSE
      const eNW = baU * vbNW - bbL * vaNW
      const eNE = baU * vbNE - bbR * vaNE
      return (ap * bp * eSW + am * bp * eSE + ap * bm * eNW + am * bm * eNE) / (da * db)
        + (ap * am / da) * (bbR - bbL)
        - (bp * bm / db) * (baU - baD)
    }

    const speeds = (sL0: number, sR0: number, sL1: number, sR1: number): [number, number] => {
      if (this.riemann === 'llf') {
        const a = Math.max(Math.abs(sL0), Math.abs(sR0), Math.abs(sL1), Math.abs(sR1))
        return [a, a]
      }
      return [Math.max(0, sR0, sR1), Math.max(0, -sL0, -sL1)]
    }

    for (let i = ng; i <= ng + n1; i++) {
      for (let j = ng; j <= ng + n2; j++) {
        for (let k = ng; k < ng + n3; k++) {
          const f1D = geom.f1Idx(i, j - 1, k), f1U = geom.f1Idx(i, j, k)
          const f2L = geom.f2Idx(i - 1, j, k), f2R = geom.f2Idx(i, j, k)
          const [ap, am] = speeds(f1SL[f1D]!, f1SR[f1D]!, f1SL[f1U]!, f1SR[f1U]!)
          const [bp, bm] = speeds(f2SL[f2L]!, f2SR[f2L]!, f2SL[f2R]!, f2SR[f2R]!)

          const b1D = phi1[f1D]! + 0.5 * amrSlope(mode, phi1[f1D - f1s2]!, phi1[f1D]!, phi1[f1U]!)
          const b1U = phi1[f1U]! - 0.5 * amrSlope(mode, phi1[f1D]!, phi1[f1U]!, phi1[f1U + f1s2]!)
          const b2L = phi2[f2L]! + 0.5 * amrSlope(mode, phi2[f2L - f2s1]!, phi2[f2L]!, phi2[f2R]!)
          const b2R = phi2[f2R]! - 0.5 * amrSlope(mode, phi2[f2L]!, phi2[f2R]!, phi2[f2R + f2s1]!)

          const cSW = geom.cellIdx(i - 1, j - 1, k), cSE = geom.cellIdx(i, j - 1, k)
          const cNW = geom.cellIdx(i - 1, j, k), cNE = geom.cellIdx(i, j, k)
          const v1SW = vc1[cSW]! + 0.5 * amrSlope(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * amrSlope(mode, vc1[cSW - s2]!, vc1[cSW]!, vc1[cNW]!)
          const v2SW = vc2[cSW]! + 0.5 * amrSlope(mode, vc2[cSW - s1]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * amrSlope(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cNW]!)
          const v1SE = vc1[cSE]! - 0.5 * amrSlope(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s1]!) + 0.5 * amrSlope(mode, vc1[cSE - s2]!, vc1[cSE]!, vc1[cNE]!)
          const v2SE = vc2[cSE]! - 0.5 * amrSlope(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s1]!) + 0.5 * amrSlope(mode, vc2[cSE - s2]!, vc2[cSE]!, vc2[cNE]!)
          const v1NW = vc1[cNW]! + 0.5 * amrSlope(mode, vc1[cNW - s1]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * amrSlope(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s2]!)
          const v2NW = vc2[cNW]! + 0.5 * amrSlope(mode, vc2[cNW - s1]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * amrSlope(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s2]!)
          const v1NE = vc1[cNE]! - 0.5 * amrSlope(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s1]!) - 0.5 * amrSlope(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s2]!)
          const v2NE = vc2[cNE]! - 0.5 * amrSlope(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s1]!) - 0.5 * amrSlope(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s2]!)

          emf3[geom.cellIdx(i, j, k)] = uct(ap, am, bp, bm, b1D, b1U, b2L, b2R, v1SW, v2SW, v1SE, v2SE, v1NW, v2NW, v1NE, v2NE)
        }
      }
    }

    for (let i = ng; i < ng + n1; i++) {
      for (let j = ng; j <= ng + n2; j++) {
        for (let k = ng; k <= ng + n3; k++) {
          const f2D = geom.f2Idx(i, j, k - 1), f2U = geom.f2Idx(i, j, k)
          const f3L = geom.f3Idx(i, j - 1, k), f3R = geom.f3Idx(i, j, k)
          const [ap, am] = speeds(f2SL[f2D]!, f2SR[f2D]!, f2SL[f2U]!, f2SR[f2U]!)
          const [bp, bm] = speeds(f3SL[f3L]!, f3SR[f3L]!, f3SL[f3R]!, f3SR[f3R]!)

          const b2D = phi2[f2D]! + 0.5 * amrSlope(mode, phi2[f2D - f2s3]!, phi2[f2D]!, phi2[f2U]!)
          const b2U = phi2[f2U]! - 0.5 * amrSlope(mode, phi2[f2D]!, phi2[f2U]!, phi2[f2U + f2s3]!)
          const b3L = phi3[f3L]! + 0.5 * amrSlope(mode, phi3[f3L - f3s2]!, phi3[f3L]!, phi3[f3R]!)
          const b3R = phi3[f3R]! - 0.5 * amrSlope(mode, phi3[f3L]!, phi3[f3R]!, phi3[f3R + f3s2]!)

          const cSW = geom.cellIdx(i, j - 1, k - 1), cSE = geom.cellIdx(i, j, k - 1)
          const cNW = geom.cellIdx(i, j - 1, k), cNE = geom.cellIdx(i, j, k)
          const v2SW = vc2[cSW]! + 0.5 * amrSlope(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * amrSlope(mode, vc2[cSW - s3]!, vc2[cSW]!, vc2[cNW]!)
          const v3SW = vc3[cSW]! + 0.5 * amrSlope(mode, vc3[cSW - s2]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * amrSlope(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cNW]!)
          const v2SE = vc2[cSE]! - 0.5 * amrSlope(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s2]!) + 0.5 * amrSlope(mode, vc2[cSE - s3]!, vc2[cSE]!, vc2[cNE]!)
          const v3SE = vc3[cSE]! - 0.5 * amrSlope(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s2]!) + 0.5 * amrSlope(mode, vc3[cSE - s3]!, vc3[cSE]!, vc3[cNE]!)
          const v2NW = vc2[cNW]! + 0.5 * amrSlope(mode, vc2[cNW - s2]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * amrSlope(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s3]!)
          const v3NW = vc3[cNW]! + 0.5 * amrSlope(mode, vc3[cNW - s2]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * amrSlope(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s3]!)
          const v2NE = vc2[cNE]! - 0.5 * amrSlope(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s2]!) - 0.5 * amrSlope(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s3]!)
          const v3NE = vc3[cNE]! - 0.5 * amrSlope(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s2]!) - 0.5 * amrSlope(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s3]!)

          emf1[geom.cellIdx(i, j, k)] = uct(ap, am, bp, bm, b2D, b2U, b3L, b3R, v2SW, v3SW, v2SE, v3SE, v2NW, v3NW, v2NE, v3NE)
        }
      }
    }

    for (let i = ng; i <= ng + n1; i++) {
      for (let j = ng; j < ng + n2; j++) {
        for (let k = ng; k <= ng + n3; k++) {
          const f3D = geom.f3Idx(i - 1, j, k), f3U = geom.f3Idx(i, j, k)
          const f1L = geom.f1Idx(i, j, k - 1), f1R = geom.f1Idx(i, j, k)
          const [ap, am] = speeds(f3SL[f3D]!, f3SR[f3D]!, f3SL[f3U]!, f3SR[f3U]!)
          const [bp, bm] = speeds(f1SL[f1L]!, f1SR[f1L]!, f1SL[f1R]!, f1SR[f1R]!)

          const b3D = phi3[f3D]! + 0.5 * amrSlope(mode, phi3[f3D - f3s1]!, phi3[f3D]!, phi3[f3U]!)
          const b3U = phi3[f3U]! - 0.5 * amrSlope(mode, phi3[f3D]!, phi3[f3U]!, phi3[f3U + f3s1]!)
          const b1L = phi1[f1L]! + 0.5 * amrSlope(mode, phi1[f1L - f1s3]!, phi1[f1L]!, phi1[f1R]!)
          const b1R = phi1[f1R]! - 0.5 * amrSlope(mode, phi1[f1L]!, phi1[f1R]!, phi1[f1R + f1s3]!)

          const cSW = geom.cellIdx(i - 1, j, k - 1), cSE = geom.cellIdx(i - 1, j, k)
          const cNW = geom.cellIdx(i, j, k - 1), cNE = geom.cellIdx(i, j, k)
          const v3SW = vc3[cSW]! + 0.5 * amrSlope(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * amrSlope(mode, vc3[cSW - s1]!, vc3[cSW]!, vc3[cNW]!)
          const v1SW = vc1[cSW]! + 0.5 * amrSlope(mode, vc1[cSW - s3]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * amrSlope(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cNW]!)
          const v3SE = vc3[cSE]! - 0.5 * amrSlope(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s3]!) + 0.5 * amrSlope(mode, vc3[cSE - s1]!, vc3[cSE]!, vc3[cNE]!)
          const v1SE = vc1[cSE]! - 0.5 * amrSlope(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s3]!) + 0.5 * amrSlope(mode, vc1[cSE - s1]!, vc1[cSE]!, vc1[cNE]!)
          const v3NW = vc3[cNW]! + 0.5 * amrSlope(mode, vc3[cNW - s3]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * amrSlope(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s1]!)
          const v1NW = vc1[cNW]! + 0.5 * amrSlope(mode, vc1[cNW - s3]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * amrSlope(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s1]!)
          const v3NE = vc3[cNE]! - 0.5 * amrSlope(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s3]!) - 0.5 * amrSlope(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s1]!)
          const v1NE = vc1[cNE]! - 0.5 * amrSlope(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s3]!) - 0.5 * amrSlope(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s1]!)

          emf2[geom.cellIdx(i, j, k)] = uct(ap, am, bp, bm, b3D, b3U, b1L, b1R, v3SW, v1SW, v3SE, v1SE, v3NW, v1NW, v3NE, v1NE)
        }
      }
    }
  }

  private computePatchRhs(
    level: number,
    patchIdx: number,
    q: Float64Array[],
    phi1: Float64Array,
    phi2: Float64Array,
    phi3: Float64Array,
    outQ: Float64Array[],
    outP1: Float64Array,
    outP2: Float64Array,
    outP3: Float64Array,
    stageTime: number,
    dt: number,
    stageBoundary: Float64Array,
    stageGeomSource: Float64Array,
    stageExtSource: Float64Array,
  ): number {
    const patch = this.levels[level]![patchIdx]!
    const {geom, metricCache} = patch
    const {ng, cells: [n1, n2, n3], nx2, nx3, dx: [dx1, dx2, dx3], dV, box, baseCells} = geom
    const scale = 2 ** level
    const gN1 = baseCells[0] * scale, gN2 = baseCells[1] * scale, gN3 = baseCells[2] * scale

    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    for (let i = ng; i <= ng + n1; i++) {
      for (let j = ng - 1; j <= ng + n2; j++) {
        for (let k = ng - 1; k <= ng + n3; k++) {
          const fIdx = geom.f1Idx(i, j, k)
          this.computeFaceFlux(patch, 0, i - 1, j, k, i, j, k, s1, metricCache.f1Met, fIdx, phi1[fIdx]!, patch.f1Flux, patch.f1SL, patch.f1SR)
        }
      }
    }
    for (let i = ng - 1; i <= ng + n1; i++) {
      for (let j = ng; j <= ng + n2; j++) {
        for (let k = ng - 1; k <= ng + n3; k++) {
          const fIdx = geom.f2Idx(i, j, k)
          this.computeFaceFlux(patch, 1, i, j - 1, k, i, j, k, s2, metricCache.f2Met, fIdx, phi2[fIdx]!, patch.f2Flux, patch.f2SL, patch.f2SR)
        }
      }
    }
    for (let i = ng - 1; i <= ng + n1; i++) {
      for (let j = ng - 1; j <= ng + n2; j++) {
        for (let k = ng; k <= ng + n3; k++) {
          const fIdx = geom.f3Idx(i, j, k)
          this.computeFaceFlux(patch, 2, i, j, k - 1, i, j, k, s3, metricCache.f3Met, fIdx, phi3[fIdx]!, patch.f3Flux, patch.f3SL, patch.f3SR)
        }
      }
    }

    if (this.divergenceControl !== 'none') {
      this.computePatchEmfs(patch, phi1, phi2, phi3)
      for (let i = ng; i <= ng + n1; i++) {
        for (let j = ng; j < ng + n2; j++) {
          for (let k = ng; k < ng + n3; k++) {
            const f = geom.f1Idx(i, j, k)
            outP1[f] =
              -(patch.emf3[geom.cellIdx(i, j + 1, k)]! - patch.emf3[geom.cellIdx(i, j, k)]!) / dx2
              + (patch.emf2[geom.cellIdx(i, j, k + 1)]! - patch.emf2[geom.cellIdx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = ng; i < ng + n1; i++) {
        for (let j = ng; j <= ng + n2; j++) {
          for (let k = ng; k < ng + n3; k++) {
            const f = geom.f2Idx(i, j, k)
            outP2[f] =
              (patch.emf3[geom.cellIdx(i + 1, j, k)]! - patch.emf3[geom.cellIdx(i, j, k)]!) / dx1
              - (patch.emf1[geom.cellIdx(i, j, k + 1)]! - patch.emf1[geom.cellIdx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = ng; i < ng + n1; i++) {
        for (let j = ng; j < ng + n2; j++) {
          for (let k = ng; k <= ng + n3; k++) {
            const f = geom.f3Idx(i, j, k)
            outP3[f] =
              -(patch.emf2[geom.cellIdx(i + 1, j, k)]! - patch.emf2[geom.cellIdx(i, j, k)]!) / dx1
              + (patch.emf1[geom.cellIdx(i, j + 1, k)]! - patch.emf1[geom.cellIdx(i, j, k)]!) / dx2
          }
        }
      }
    }

    let maxRate = 0
    const nUpdate = this.divergenceControl === 'none' ? NV : NQ
    const g = this.gScratch[0]!, w = this.work[0]!, pc = this.pc, cc = this.cc
    const ext = this.externalSource, area1 = dx2 * dx3, area2 = dx1 * dx3, area3 = dx1 * dx2

    for (let i = ng; i < ng + n1; i++) {
      const ci = i - ng, gi = box.i0 + ci
      for (let j = ng; j < ng + n2; j++) {
        const cj = j - ng, gj = box.j0 + cj
        for (let k = ng; k < ng + n3; k++) {
          const ck = k - ng, gk = box.k0 + ck
          const c = geom.cellIdx(i, j, k)
          const isLeaf = patch.coveredMask[(ci * n2 + cj) * n3 + ck]! === 0

          const f1L = geom.f1Idx(i, j, k), f1R = geom.f1Idx(i + 1, j, k)
          const f2L = geom.f2Idx(i, j, k), f2R = geom.f2Idx(i, j + 1, k)
          const f3L = geom.f3Idx(i, j, k), f3R = geom.f3Idx(i, j, k + 1)

          const sp1 = Math.max(Math.abs(patch.f1SL[f1L]!), Math.abs(patch.f1SR[f1L]!), Math.abs(patch.f1SL[f1R]!), Math.abs(patch.f1SR[f1R]!))
          const sp2 = Math.max(Math.abs(patch.f2SL[f2L]!), Math.abs(patch.f2SR[f2L]!), Math.abs(patch.f2SL[f2R]!), Math.abs(patch.f2SR[f2R]!))
          const sp3 = Math.max(Math.abs(patch.f3SL[f3L]!), Math.abs(patch.f3SR[f3L]!), Math.abs(patch.f3SL[f3R]!), Math.abs(patch.f3SR[f3R]!))
          maxRate = Math.max(maxRate, sp1 / dx1 + sp2 / dx2 + sp3 / dx3)

          const b1L = f1L * NV, b1R = f1R * NV, b2L = f2L * NV, b2R = f2R * NV, b3L = f3L * NV, b3R = f3R * NV
          for (let m = 0; m < nUpdate; m++) {
            outQ[m]![c] =
              -(patch.f1Flux[b1R + m]! - patch.f1Flux[b1L + m]!) / dx1
              - (patch.f2Flux[b2R + m]! - patch.f2Flux[b2L + m]!) / dx2
              - (patch.f3Flux[b3R + m]! - patch.f3Flux[b3L + m]!) / dx3
          }

          if (isLeaf) {
            if (!this.periodic[0] && gi === 0) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! -= patch.f1Flux[b1L + m]! * area1
            if (!this.periodic[0] && gi === gN1 - 1) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! += patch.f1Flux[b1R + m]! * area1
            if (!this.periodic[1] && gj === 0) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! -= patch.f2Flux[b2L + m]! * area2
            if (!this.periodic[1] && gj === gN2 - 1) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! += patch.f2Flux[b2R + m]! * area2
            if (!this.periodic[2] && gk === 0) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! -= patch.f3Flux[b3L + m]! * area3
            if (!this.periodic[2] && gk === gN3 - 1) for (let m = 0; m < nUpdate; m++) stageBoundary[m]! += patch.f3Flux[b3R + m]! * area3
          }

          metricCache.readCellMetric(c, g, true)
          const sg = metricCache.cellSqrtGamma(c)
          pc.rho = patch.P[0]![c]!; pc.p = patch.P[1]![c]!
          pc.v1 = patch.P[2]![c]!; pc.v2 = patch.P[3]![c]!; pc.v3 = patch.P[4]![c]!
          pc.b1 = patch.P[5]![c]!; pc.b2 = patch.P[6]![c]!; pc.b3 = patch.P[7]![c]!
          if (!evaluateKerrFluid(pc, g, this.eos, w)) {
            throw new KerrFluidError('invalid-state', `Invalid cell state on level ${level} at (${ci}, ${cj}, ${ck})`)
          }
          sourceFromWork3D(w, g, this.src3)
          for (let a = 0; a < 3; a++) {
            const sgSrc = sg * this.src3[a]!
            outQ[1 + a]![c]! += sgSrc
            if (isLeaf) stageGeomSource[1 + a]! += sgSrc * dV
          }

          if (ext) {
            cc.D = q[0]![c]! / sg; cc.s1 = q[1]![c]! / sg; cc.s2 = q[2]![c]! / sg; cc.s3 = q[3]![c]! / sg
            cc.e = q[4]![c]! / sg; cc.b1 = q[5]![c]! / sg; cc.b2 = q[6]![c]! / sg; cc.b3 = q[7]![c]! / sg
            this.radCell[0] = gi; this.radCell[1] = gj; this.radCell[2] = gk
            this.radCoord[0] = geom.x1c[i]!; this.radCoord[1] = geom.x2c[j]!; this.radCoord[2] = geom.x3c[k]!
            this.radForce.gt = 0; this.radForce.gx1 = 0; this.radForce.gx2 = 0; this.radForce.gx3 = 0
            ext({
              time: this.time,
              stageTime,
              dt,
              cell: this.radCell,
              coordinates: this.radCoord,
              primitive: pc,
              conserved: cc,
              metric: g,
            }, this.radForce)
            if (
              !Number.isFinite(this.radForce.gt)
              || !Number.isFinite(this.radForce.gx1)
              || !Number.isFinite(this.radForce.gx2)
              || !Number.isFinite(this.radForce.gx3)
            ) {
              throw new KerrFluidError('invalid-input', 'External radiation source returned a non-finite 4-force')
            }
            const ev = covariantForceToEvolvedSource(this.radForce, g)
            const r1 = sg * ev.s1, r2 = sg * ev.s2, r3 = sg * ev.s3, re = sg * ev.energy
            outQ[1]![c]! += r1; outQ[2]![c]! += r2; outQ[3]![c]! += r3; outQ[4]![c]! += re
            if (isLeaf) {
              stageExtSource[1]! += r1 * dV
              stageExtSource[2]! += r2 * dV
              stageExtSource[3]! += r3 * dV
              stageExtSource[4]! += re * dV
            }
          }
        }
      }
    }

    return maxRate
  }

  private recordStageReflux(level: number, weightDt: number): void {
    if (level === 0 && this.divergenceControl !== 'none') {
      const root = this.levels[0]![0]!
      for (let i = 0; i < root.geom.totalCells; i++) {
        root.accumEmf1[i]! += weightDt * root.emf1[i]!
        root.accumEmf2[i]! += weightDt * root.emf2[i]!
        root.accumEmf3[i]! += weightDt * root.emf3[i]!
      }
    }

    // Record as coarse into interfaces[level]
    if (level + 1 < this.levels.length) {
      const iface = this.interfaces[level]!
      const cPatches = this.levels[level]!
      for (let fIdx = 0; fIdx < iface.faces.length; fIdx++) {
        const pair = iface.faces[fIdx]!
        const cPatch = cPatches[pair.coarsePatchIndex]!
        const cg = cPatch.geom
        const [fi, fj, fk] = pair.coarseFace
        const [dx1, dx2, dx3] = cg.dx
        const area = pair.axis === 0 ? dx2 * dx3 : pair.axis === 1 ? dx1 * dx3 : dx1 * dx2
        const fOffset = pair.axis === 0
          ? cg.f1Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)
          : pair.axis === 1
            ? cg.f2Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)
            : cg.f3Idx(fi + cg.ng, fj + cg.ng, fk + cg.ng)
        const fluxArr = pair.axis === 0 ? cPatch.f1Flux : pair.axis === 1 ? cPatch.f2Flux : cPatch.f3Flux
        iface.fluxRegister.recordCoarseFlux(fIdx, weightDt, area, fluxArr, fOffset * NV)
      }
      if (this.divergenceControl !== 'none') {
        for (let eIdx = 0; eIdx < iface.edges.length; eIdx++) {
          const pair = iface.edges[eIdx]!
          const cPatch = cPatches[pair.coarsePatchIndex]!
          const cg = cPatch.geom
          const [ie, je, ke] = pair.coarseEdge
          const c = cg.cellIdx(ie + cg.ng, je + cg.ng, ke + cg.ng)
          const emf = pair.edgeAxis === 0 ? cPatch.emf1[c]! : pair.edgeAxis === 1 ? cPatch.emf2[c]! : cPatch.emf3[c]!
          iface.curlRegister.recordCoarseEmf(eIdx, weightDt, emf)
        }
      }
    }

    // Record as fine into interfaces[level - 1]
    if (level > 0) {
      const iface = this.interfaces[level - 1]!
      const fPatches = this.levels[level]!
      for (let pIdx = 0; pIdx < fPatches.length; pIdx++) {
        const fPatch = fPatches[pIdx]!
        const fg = fPatch.geom
        const [dx1, dx2, dx3] = fg.dx
        const area0 = dx2 * dx3, area1 = dx1 * dx3, area2 = dx1 * dx2
        for (const item of iface.fineFaceLookup[pIdx]!) {
          const area = item.axis === 0 ? area0 : item.axis === 1 ? area1 : area2
          const fOffset = item.axis === 0
            ? fg.f1Idx(item.fi + fg.ng, item.fj + fg.ng, item.fk + fg.ng)
            : item.axis === 1
              ? fg.f2Idx(item.fi + fg.ng, item.fj + fg.ng, item.fk + fg.ng)
              : fg.f3Idx(item.fi + fg.ng, item.fj + fg.ng, item.fk + fg.ng)
          const fluxArr = item.axis === 0 ? fPatch.f1Flux : item.axis === 1 ? fPatch.f2Flux : fPatch.f3Flux
          iface.fluxRegister.accumulateFineFlux(item.faceIdx, weightDt, area, fluxArr, fOffset * NV)
        }
        if (this.divergenceControl !== 'none') {
          for (const item of iface.fineEdgeLookup[pIdx]!) {
            const c0 = fg.cellIdx(item.e0[0] + fg.ng, item.e0[1] + fg.ng, item.e0[2] + fg.ng)
            const c1 = fg.cellIdx(item.e1[0] + fg.ng, item.e1[1] + fg.ng, item.e1[2] + fg.ng)
            const emfArr = item.edgeAxis === 0 ? fPatch.emf1 : item.edgeAxis === 1 ? fPatch.emf2 : fPatch.emf3
            iface.curlRegister.accumulateFineEmf(item.edgeIdx, weightDt, emfArr[c0]!, emfArr[c1]!)
          }
        }
      }
    }
  }

  private advanceLevel(
    level: number,
    dt: number,
    parentStartTime: number,
    parentDt: number,
    bndAccum: Float64Array,
    gSrcAccum: Float64Array,
    eSrcAccum: Float64Array,
    floorAccum: Float64Array,
  ): void {
    const patches = this.levels[level]!
    const hasFiner = level + 1 < this.levels.length
    if (hasFiner) {
      for (const p of patches) p.snapshotStart()
    }

    const levelTime = this.clock.levelTime[level]!
    const weights = this.integrator === 'euler' ? [1] : this.integrator === 'rk2' ? [0.5, 0.5] : [1 / 6, 1 / 6, 2 / 3]
    const nUpdate = this.divergenceControl === 'none' ? NV : NQ
    const stageTimes = weights.length === 1
      ? [levelTime]
      : weights.length === 2
        ? [levelTime, levelTime + dt]
        : [levelTime, levelTime + dt, levelTime + 0.5 * dt]

    const thetaAt = (t: number) => parentDt > 0 ? (t - parentStartTime) / parentDt : 0

    const axpyLevel = (
      dstQ: Float64Array[][],
      dstP1: Float64Array[],
      dstP2: Float64Array[],
      dstP3: Float64Array[],
      terms: [number, number][],
    ) => {
      for (let pIdx = 0; pIdx < patches.length; pIdx++) {
        const patch = patches[pIdx]!
        const {ng, cells: [n1, n2, n3]} = patch.geom
        for (let m = 0; m < nUpdate; m++) {
          const d = dstQ[pIdx]![m]!, q0 = patch.Q[m]!
          for (let i = ng; i < ng + n1; i++) {
            for (let j = ng; j < ng + n2; j++) {
              for (let k = ng; k < ng + n3; k++) {
                const c = patch.geom.cellIdx(i, j, k)
                let v = q0[c]!
                for (const [coef, rIdx] of terms) v += coef * dt * patch.rhsQ[rIdx]![m]![c]!
                d[c] = v
              }
            }
          }
        }
        if (this.divergenceControl !== 'none') {
          const dp1 = dstP1[pIdx]!, dp2 = dstP2[pIdx]!, dp3 = dstP3[pIdx]!
          for (let i = ng; i <= ng + n1; i++) {
            for (let j = ng; j < ng + n2; j++) {
              for (let k = ng; k < ng + n3; k++) {
                const f = patch.geom.f1Idx(i, j, k)
                let v = patch.Phi1[f]!
                for (const [coef, rIdx] of terms) v += coef * dt * patch.rhsP1[rIdx]![f]!
                dp1[f] = v
              }
            }
          }
          for (let i = ng; i < ng + n1; i++) {
            for (let j = ng; j <= ng + n2; j++) {
              for (let k = ng; k < ng + n3; k++) {
                const f = patch.geom.f2Idx(i, j, k)
                let v = patch.Phi2[f]!
                for (const [coef, rIdx] of terms) v += coef * dt * patch.rhsP2[rIdx]![f]!
                dp2[f] = v
              }
            }
          }
          for (let i = ng; i < ng + n1; i++) {
            for (let j = ng; j < ng + n2; j++) {
              for (let k = ng; k <= ng + n3; k++) {
                const f = patch.geom.f3Idx(i, j, k)
                let v = patch.Phi3[f]!
                for (const [coef, rIdx] of terms) v += coef * dt * patch.rhsP3[rIdx]![f]!
                dp3[f] = v
              }
            }
          }
        }
      }
    }

    const runStage = (
      stageIdx: number,
      sQ: Float64Array[][],
      sP1: Float64Array[],
      sP2: Float64Array[],
      sP3: Float64Array[],
    ) => {
      const tStage = stageTimes[stageIdx]!
      const theta = thetaAt(tStage)
      for (let pIdx = 0; pIdx < patches.length; pIdx++) {
        this.preparePatchGhostAndPrimitives(level, pIdx, sQ[pIdx]!, sP1[pIdx]!, sP2[pIdx]!, sP3[pIdx]!, sQ, sP1, sP2, sP3, theta)
      }
      const sb = new Float64Array(NV), sg = new Float64Array(NQ), se = new Float64Array(NQ)
      let maxRate = 0
      for (let pIdx = 0; pIdx < patches.length; pIdx++) {
        const patch = patches[pIdx]!
        const rate = this.computePatchRhs(
          level, pIdx, sQ[pIdx]!, sP1[pIdx]!, sP2[pIdx]!, sP3[pIdx]!,
          patch.rhsQ[stageIdx]!, patch.rhsP1[stageIdx]!, patch.rhsP2[stageIdx]!, patch.rhsP3[stageIdx]!,
          tStage, dt, sb, sg, se,
        )
        if (rate > maxRate) maxRate = rate
      }
      const cNum = maxRate * dt
      if (cNum > 1) {
        throw new KerrFluidError('cfl-violation', `AMR level ${level} Courant number ${cNum} exceeds 1`, {level, courant: cNum})
      }
      this.courant = Math.max(this.courant, cNum)
      const wgt = weights[stageIdx]!
      for (let m = 0; m < NV; m++) bndAccum[m]! += wgt * dt * sb[m]!
      for (let m = 0; m < NQ; m++) {
        gSrcAccum[m]! += wgt * dt * sg[m]!
        eSrcAccum[m]! += wgt * dt * se[m]!
      }
      this.recordStageReflux(level, wgt * dt)
    }

    // Stage 0
    runStage(
      0,
      patches.map(p => p.Q),
      patches.map(p => p.Phi1),
      patches.map(p => p.Phi2),
      patches.map(p => p.Phi3),
    )

    if (weights.length > 1) {
      const s1Q = patches.map(p => p.stage1Q)
      const s1P1 = patches.map(p => p.stage1P1)
      const s1P2 = patches.map(p => p.stage1P2)
      const s1P3 = patches.map(p => p.stage1P3)
      axpyLevel(s1Q, s1P1, s1P2, s1P3, [[1, 0]])
      runStage(1, s1Q, s1P1, s1P2, s1P3)

      if (weights.length > 2) {
        const s2Q = patches.map(p => p.stage2Q)
        const s2P1 = patches.map(p => p.stage2P1)
        const s2P2 = patches.map(p => p.stage2P2)
        const s2P3 = patches.map(p => p.stage2P3)
        axpyLevel(s2Q, s2P1, s2P2, s2P3, [[0.25, 0], [0.25, 1]])
        runStage(2, s2Q, s2P1, s2P2, s2P3)
      }
    }

    const finalTerms: [number, number][] = weights.length === 1
      ? [[1, 0]]
      : weights.length === 2
        ? [[0.5, 0], [0.5, 1]]
        : [[1 / 6, 0], [1 / 6, 1], [2 / 3, 2]]

    axpyLevel(
      patches.map(p => p.Q),
      patches.map(p => p.Phi1),
      patches.map(p => p.Phi2),
      patches.map(p => p.Phi3),
      finalTerms,
    )

    for (const patch of patches) {
      if (this.divergenceControl !== 'none') {
        syncCellMagneticFromFaces3D(patch.Phi1, patch.Phi2, patch.Phi3, patch.Q, patch.geom)
      }
      const rec = recoverPatchPrimitives3D(patch.Q, patch.P, patch.geom, patch.metricCache, this.eos, {
        floors: this.floors,
        commit: true,
        coveredMask: patch.coveredMask,
      })
      this.floorCells += rec.floorCells
      this.recoveryFailures += rec.recoveryFailures
      this.maxRecoveryIterations = Math.max(this.maxRecoveryIterations, rec.maxIterations)
      for (let m = 0; m < NQ; m++) floorAccum[m]! += rec.floorChange[m]!
    }

    this.clock.advanceLevel(level, dt)

    // Subcycle level + 1 and synchronize via face restriction, edge-EMF curl reflux, cell restriction, and flux reflux.
    if (hasFiner) {
      const fineMaxDt = this.stableStep(level + 1)
      const plan = planSubcycleSteps(levelTime, dt, fineMaxDt, this.subcycleRatio)
      for (let s = 0; s < plan.substeps; s++) {
        this.advanceLevel(level + 1, plan.dtFine, levelTime, dt, bndAccum, gSrcAccum, eSrcAccum, floorAccum)
      }

      const iface = this.interfaces[level]!
      const finePatches = this.levels[level + 1]!
      const cQArr = patches.map(p => p.Q)
      const cGeoms = patches.map(p => p.geom)
      const cP1Arr = patches.map(p => p.Phi1)
      const cP2Arr = patches.map(p => p.Phi2)
      const cP3Arr = patches.map(p => p.Phi3)

      if (this.divergenceControl !== 'none') {
        for (const fPatch of finePatches) {
          for (const cPatch of patches) {
            restrictFaceFluxes3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.geom, fPatch.Phi1, fPatch.Phi2, fPatch.Phi3, fPatch.geom)
          }
        }
        if (level === 0) {
          const root = patches[0]!
          const rg = root.geom
          for (let eIdx = 0; eIdx < iface.edges.length; eIdx++) {
            const pair = iface.edges[eIdx]!
            if (pair.coarsePatchIndex !== 0) continue
            const [ie, je, ke] = pair.coarseEdge
            const c = rg.cellIdx(ie + rg.ng, je + rg.ng, ke + rg.ng)
            const dm = iface.curlRegister.mismatch(eIdx)
            if (pair.edgeAxis === 0) root.accumEmf1[c]! += dm
            else if (pair.edgeAxis === 1) root.accumEmf2[c]! += dm
            else root.accumEmf3[c]! += dm
          }
        }
        const curlRep = iface.curlRegister.applyCurlCorrection(cP1Arr, cP2Arr, cP3Arr, cGeoms)
        this.curlCorrectionCount += curlRep.uncoveredFacesCorrected
        for (const cPatch of patches) {
          this.syncPeriodicCoarseBoundaryFaces(cPatch)
        }
      }

      for (const fPatch of finePatches) {
        for (const cPatch of patches) {
          restrictFluidCells3D(cPatch.Q, cPatch.geom, fPatch.Q, fPatch.geom, this.divergenceControl === 'none' ? NV : NQ)
        }
      }

      const fluxRep = iface.fluxRegister.applyReflux(cQArr, cGeoms)
      this.refluxCount += fluxRep.facesRefluxed

      for (const cPatch of patches) {
        if (this.divergenceControl !== 'none') {
          syncCellMagneticFromFaces3D(cPatch.Phi1, cPatch.Phi2, cPatch.Phi3, cPatch.Q, cPatch.geom)
        }
        const rec = recoverPatchPrimitives3D(cPatch.Q, cPatch.P, cPatch.geom, cPatch.metricCache, this.eos, {
          floors: this.floors,
          commit: true,
          coveredMask: cPatch.coveredMask,
        })
        this.floorCells += rec.floorCells
        this.recoveryFailures += rec.recoveryFailures
        this.maxRecoveryIterations = Math.max(this.maxRecoveryIterations, rec.maxIterations)
        for (let m = 0; m < NQ; m++) floorAccum[m]! += rec.floorChange[m]!
      }
    }
  }

  /** Advance one synchronized multi-level Berger–Oliger step of size `dt` on root level 0. */
  step(dt = this.stableStep(0)): number {
    if (!(Number.isFinite(dt) && dt > 0)) {
      throw new KerrFluidError('invalid-input', 'dt must be positive and finite')
    }
    for (const lvlPatches of this.levels) {
      for (const p of lvlPatches) {
        p.snapshotBackup()
        p.accumEmf1.fill(0)
        p.accumEmf2.fill(0)
        p.accumEmf3.fill(0)
      }
    }
    for (const iface of this.interfaces) {
      iface.fluxRegister.reset()
      iface.curlRegister.reset()
    }

    const saved = {
      courant: this.courant,
      floorCells: this.floorCells,
      recoveryFailures: this.recoveryFailures,
      maxRecoveryIterations: this.maxRecoveryIterations,
      refluxCount: this.refluxCount,
      curlCorrectionCount: this.curlCorrectionCount,
      levelTime: this.clock.levelTime.slice(),
      levelSteps: this.clock.levelSteps.slice(),
    }

    const bnd = new Float64Array(NV)
    const gSrc = new Float64Array(NQ)
    const eSrc = new Float64Array(NQ)
    const flr = new Float64Array(NQ)
    this.courant = 0

    try {
      this.advanceLevel(0, dt, this.time, dt, bnd, gSrc, eSrc, flr)
    } catch (err) {
      for (const lvlPatches of this.levels) {
        for (const p of lvlPatches) p.restoreBackup()
      }
      for (const iface of this.interfaces) {
        iface.fluxRegister.reset()
        iface.curlRegister.reset()
      }
      this.courant = saved.courant
      this.floorCells = saved.floorCells
      this.recoveryFailures = saved.recoveryFailures
      this.maxRecoveryIterations = saved.maxRecoveryIterations
      this.refluxCount = saved.refluxCount
      this.curlCorrectionCount = saved.curlCorrectionCount
      this.clock.levelTime.set(saved.levelTime)
      this.clock.levelSteps.set(saved.levelSteps)
      throw err
    }

    if (this.divergenceControl !== 'none') {
      const root = this.levels[0]![0]!
      const {geom} = root
      const {ng, cells: [n1, n2, n3], dx: [dx1, dx2, dx3]} = geom
      let b5 = 0
      for (let i = ng; i <= ng + n1; i++) {
        const w = (i === ng || i === ng + n1) ? 0.5 : 1
        let s = 0
        for (let k = ng; k < ng + n3; k++) s += (root.accumEmf3[geom.cellIdx(i, ng + n2, k)]! - root.accumEmf3[geom.cellIdx(i, ng, k)]!) * dx3
        for (let j = ng; j < ng + n2; j++) s -= (root.accumEmf2[geom.cellIdx(i, j, ng + n3)]! - root.accumEmf2[geom.cellIdx(i, j, ng)]!) * dx2
        b5 += w * dx1 * s
      }
      let b6 = 0
      for (let j = ng; j <= ng + n2; j++) {
        const w = (j === ng || j === ng + n2) ? 0.5 : 1
        let s = 0
        for (let k = ng; k < ng + n3; k++) s -= (root.accumEmf3[geom.cellIdx(ng + n1, j, k)]! - root.accumEmf3[geom.cellIdx(ng, j, k)]!) * dx3
        for (let i = ng; i < ng + n1; i++) s += (root.accumEmf1[geom.cellIdx(i, j, ng + n3)]! - root.accumEmf1[geom.cellIdx(i, j, ng)]!) * dx1
        b6 += w * dx2 * s
      }
      let b7 = 0
      for (let k = ng; k <= ng + n3; k++) {
        const w = (k === ng || k === ng + n3) ? 0.5 : 1
        let s = 0
        for (let j = ng; j < ng + n2; j++) s += (root.accumEmf2[geom.cellIdx(ng + n1, j, k)]! - root.accumEmf2[geom.cellIdx(ng, j, k)]!) * dx2
        for (let i = ng; i < ng + n1; i++) s -= (root.accumEmf1[geom.cellIdx(i, ng + n2, k)]! - root.accumEmf1[geom.cellIdx(i, ng, k)]!) * dx1
        b7 += w * dx3 * s
      }
      bnd[5] = b5
      bnd[6] = b6
      bnd[7] = b7
    }

    for (let m = 0; m < NV; m++) this.boundaryNet[m]! += bnd[m]!
    for (let m = 0; m < NQ; m++) {
      this.geomSourceIntegral[m]! += gSrc[m]!
      this.extSourceIntegral[m]! += eSrc[m]!
      this.floorChange[m]! += flr[m]!
    }
    this.time += dt
    this.steps++
    this.lastDt = dt
    return dt
  }

  /** Advance to `tEnd` using CFL-limited level-0 steps and automatic subcycling. */
  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 100_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) {
      throw new KerrFluidError('invalid-input', 'tEnd must be finite and not before the current time')
    }
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) {
        throw new KerrFluidError('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      }
      this.step(Math.min(this.stableStep(0), tEnd - this.time))
    }
  }

  /** Dynamically regrid levels 1..maxLevel using multi-physics GRMHD error tagging and 2:1 nesting. */
  adapt(criteria: AmrTaggingCriteria = {}): AmrRegridReport {
    if (this.maxLevel === 0) {
      const stats = this.diagnostics()
      return {levels: 1, patchCount: 1, leafCells: stats.leafCellCount, maxDivergenceB: stats.maxDivergenceB}
    }
    const nextBoxes: AmrBox3D[][] = [[this.levels[0]![0]!.geom.box]]
    const buf = criteria.bufferCells ?? 1

    for (let l = 0; l < this.maxLevel; l++) {
      const parentPatches = this.levels[l]
      if (!parentPatches || parentPatches.length === 0) break
      const childBoxes: AmrBox3D[] = []
      for (let pIdx = 0; pIdx < parentPatches.length; pIdx++) {
        const patch = parentPatches[pIdx]!
        // Fill ghosts on parent before computing gradient/Löhner indicators
        this.preparePatchGhostAndPrimitives(
          l, pIdx, patch.Q, patch.Phi1, patch.Phi2, patch.Phi3,
          parentPatches.map(x => x.Q),
          parentPatches.map(x => x.Phi1),
          parentPatches.map(x => x.Phi2),
          parentPatches.map(x => x.Phi3),
          0,
        )
        const rep = computeGrmhdErrorIndicators3D(patch.P, patch.geom, patch.metricCache, this.eos, criteria)
        const boxes = planRefinedBoxesFromTags3D(rep.taggedMask, patch.geom, this.periodic, {
          bufferCells: buf,
          allowedParentBoxes: l > 0 ? nextBoxes[l] : undefined,
        })
        childBoxes.push(...boxes)
      }
      if (childBoxes.length === 0) break
      nextBoxes.push(childBoxes)
    }

    return this.adaptWithBoxes(nextBoxes)
  }

  /** Regrid to an explicit 2:1-nested box hierarchy while conserving fluid states and ∇·(√γ B) = 0. */
  adaptWithBoxes(levelBoxes: readonly (readonly AmrBox3D[])[]): AmrRegridReport {
    const rootBox = this.levels[0]![0]!.geom.box
    let normalized: AmrBox3D[][]
    if (levelBoxes.length > 0) {
      const first = levelBoxes[0]!
      const isRootFirst =
        first.length === 1
        && first[0]!.i0 === rootBox.i0 && first[0]!.i1 === rootBox.i1
        && first[0]!.j0 === rootBox.j0 && first[0]!.j1 === rootBox.j1
        && first[0]!.k0 === rootBox.k0 && first[0]!.k1 === rootBox.k1
      normalized = isRootFirst
        ? levelBoxes.map(arr => [...arr])
        : [[rootBox], ...levelBoxes.map(arr => [...arr])]
    } else {
      normalized = [[rootBox]]
    }
    const oldLevels = this.levels
    const oldInterfaces = this.interfaces
    try {
      this.rebuildHierarchy(normalized)
      return this.transferRegridState(oldLevels)
    } catch (error) {
      this.levels = oldLevels
      this.interfaces = oldInterfaces
      throw error
    }
  }

  private transferRegridState(oldLevels: readonly (readonly MagneticAmrPatch3D[])[]): AmrRegridReport {
    // The old hierarchy is synchronized. Its root already holds restricted data for derefinement.
    const oldRoot = oldLevels[0]![0]!
    const newRoot = this.levels[0]![0]!
    for (let m = 0; m < NV; m++) newRoot.Q[m]!.set(oldRoot.Q[m]!)
    for (let m = 0; m < NV; m++) newRoot.P[m]!.set(oldRoot.P[m]!)
    newRoot.Phi1.set(oldRoot.Phi1)
    newRoot.Phi2.set(oldRoot.Phi2)
    newRoot.Phi3.set(oldRoot.Phi3)

    const floorChange = new Float64Array(NQ)
    let floorCells = 0
    let recoveryFailures = 0
    let maxRecoveryIterations = 0
    for (let l = 1; l < this.levels.length; l++) {
      const parentPatches = this.levels[l - 1]!
      const oldAtL = oldLevels[l] ?? []
      for (const newPatch of this.levels[l]!) {
        const ng = newPatch.geom

        // Restrict interpolation to cells owned by each donor patch. Parent ghost cells
        // can supply slopes but must never overwrite the neighboring patch's data.
        const transfers = parentPatches.flatMap(parent => {
          const pb = parent.geom.box
          const pi0 = Math.max(pb.i0, ng.box.i0 / 2), pi1 = Math.min(pb.i1, ng.box.i1 / 2)
          const pj0 = Math.max(pb.j0, ng.box.j0 / 2), pj1 = Math.min(pb.j1, ng.box.j1 / 2)
          const pk0 = Math.max(pb.k0, ng.box.k0 / 2), pk1 = Math.min(pb.k1, ng.box.k1 / 2)
          if (pi0 >= pi1 || pj0 >= pj1 || pk0 >= pk1) return []
          return [{parent, range: {pi0, pi1, pj0, pj1, pk0, pk1}}]
        })
        if (this.divergenceControl !== 'none') {
          for (const {parent, range} of transfers) {
            prolongateStaggeredPatch3D(
              parent.Phi1, parent.Phi2, parent.Phi3, parent.geom,
              newPatch.Phi1, newPatch.Phi2, newPatch.Phi3, ng,
              {slopeMode: this.reconstruction, parentRange: range},
            )
          }
        }

        const overlaps = oldAtL.flatMap(oldPatch => {
          const og = oldPatch.geom
          const i0 = Math.max(ng.box.i0, og.box.i0), i1 = Math.min(ng.box.i1, og.box.i1)
          const j0 = Math.max(ng.box.j0, og.box.j0), j1 = Math.min(ng.box.j1, og.box.j1)
          const k0 = Math.max(ng.box.k0, og.box.k0), k1 = Math.min(ng.box.k1, og.box.k1)
          return i0 < i1 && j0 < j1 && k0 < k1 ? [{oldPatch, og, i0, i1, j0, j1, k0, k1}] : []
        })

        // Retain every staggered face bounding surviving fine cells.
        for (const {oldPatch, og, i0, i1, j0, j1, k0, k1} of overlaps) {
          if (this.divergenceControl !== 'none') {
            for (let gi = i0; gi <= i1; gi++) {
              const ni = gi - ng.box.i0 + ng.ng, oi = gi - og.box.i0 + og.ng
              for (let gj = j0; gj < j1; gj++) {
                const nj = gj - ng.box.j0 + ng.ng, oj = gj - og.box.j0 + og.ng
                for (let gk = k0; gk < k1; gk++) {
                  const nk = gk - ng.box.k0 + ng.ng, ok = gk - og.box.k0 + og.ng
                  newPatch.Phi1[ng.f1Idx(ni, nj, nk)] = oldPatch.Phi1[og.f1Idx(oi, oj, ok)]!
                }
              }
            }
            for (let gi = i0; gi < i1; gi++) {
              const ni = gi - ng.box.i0 + ng.ng, oi = gi - og.box.i0 + og.ng
              for (let gj = j0; gj <= j1; gj++) {
                const nj = gj - ng.box.j0 + ng.ng, oj = gj - og.box.j0 + og.ng
                for (let gk = k0; gk < k1; gk++) {
                  const nk = gk - ng.box.k0 + ng.ng, ok = gk - og.box.k0 + og.ng
                  newPatch.Phi2[ng.f2Idx(ni, nj, nk)] = oldPatch.Phi2[og.f2Idx(oi, oj, ok)]!
                }
              }
            }
            for (let gi = i0; gi < i1; gi++) {
              const ni = gi - ng.box.i0 + ng.ng, oi = gi - og.box.i0 + og.ng
              for (let gj = j0; gj < j1; gj++) {
                const nj = gj - ng.box.j0 + ng.ng, oj = gj - og.box.j0 + og.ng
                for (let gk = k0; gk <= k1; gk++) {
                  const nk = gk - ng.box.k0 + ng.ng, ok = gk - og.box.k0 + og.ng
                  newPatch.Phi3[ng.f3Idx(ni, nj, nk)] = oldPatch.Phi3[og.f3Idx(oi, oj, ok)]!
                }
              }
            }
          }
        }

        if (this.divergenceControl !== 'none') {
          // Re-solve Balsara 2001 interior fine faces on any newly refined coarse parent bordering copied old fine faces
          const [fn1, fn2, fn3] = ng.cells
          for (let fiBase = ng.ng; fiBase < ng.ng + fn1; fiBase += 2) {
            const gi = ng.box.i0 + fiBase - ng.ng
            for (let fjBase = ng.ng; fjBase < ng.ng + fn2; fjBase += 2) {
              const gj = ng.box.j0 + fjBase - ng.ng
              for (let fkBase = ng.ng; fkBase < ng.ng + fn3; fkBase += 2) {
                const gk = ng.box.k0 + fkBase - ng.ng
                const wasCopied = oldAtL.some(op =>
                  gi >= op.geom.box.i0 && gi + 1 < op.geom.box.i1
                  && gj >= op.geom.box.j0 && gj + 1 < op.geom.box.j1
                  && gk >= op.geom.box.k0 && gk + 1 < op.geom.box.k1,
                )
                if (wasCopied) continue
                const x1Low = [
                  newPatch.Phi1[ng.f1Idx(fiBase, fjBase, fkBase)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase, fjBase + 1, fkBase)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase, fjBase, fkBase + 1)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase, fjBase + 1, fkBase + 1)]!,
                ] as const
                const x1High = [
                  newPatch.Phi1[ng.f1Idx(fiBase + 2, fjBase, fkBase)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase + 2, fjBase + 1, fkBase)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase + 2, fjBase, fkBase + 1)]!,
                  newPatch.Phi1[ng.f1Idx(fiBase + 2, fjBase + 1, fkBase + 1)]!,
                ] as const
                const x2Low = [
                  newPatch.Phi2[ng.f2Idx(fiBase, fjBase, fkBase)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase + 1, fjBase, fkBase)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase, fjBase, fkBase + 1)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase + 1, fjBase, fkBase + 1)]!,
                ] as const
                const x2High = [
                  newPatch.Phi2[ng.f2Idx(fiBase, fjBase + 2, fkBase)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase + 1, fjBase + 2, fkBase)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase, fjBase + 2, fkBase + 1)]!,
                  newPatch.Phi2[ng.f2Idx(fiBase + 1, fjBase + 2, fkBase + 1)]!,
                ] as const
                const x3Low = [
                  newPatch.Phi3[ng.f3Idx(fiBase, fjBase, fkBase)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase + 1, fjBase, fkBase)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase, fjBase + 1, fkBase)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase + 1, fjBase + 1, fkBase)]!,
                ] as const
                const x3High = [
                  newPatch.Phi3[ng.f3Idx(fiBase, fjBase, fkBase + 2)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase + 1, fjBase, fkBase + 2)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase, fjBase + 1, fkBase + 2)]!,
                  newPatch.Phi3[ng.f3Idx(fiBase + 1, fjBase + 1, fkBase + 2)]!,
                ] as const
                const interior = reconstructInteriorFineFacesBalsara3D(
                  {x1Low, x1High, x2Low, x2High, x3Low, x3High},
                  ng.dx,
                )
                const pairs = [[0, 0], [1, 0], [0, 1], [1, 1]] as const
                for (let idx = 0; idx < 4; idx++) {
                  const [du, dv] = pairs[idx]!
                  newPatch.Phi1[ng.f1Idx(fiBase + 1, fjBase + du, fkBase + dv)] = interior.x1Mid[idx]!
                  newPatch.Phi2[ng.f2Idx(fiBase + du, fjBase + 1, fkBase + dv)] = interior.x2Mid[idx]!
                  newPatch.Phi3[ng.f3Idx(fiBase + du, fjBase + dv, fkBase + 1)] = interior.x3Mid[idx]!
                }
              }
            }
          }
        }

        const ct = this.divergenceControl !== 'none'
        for (const {parent, range} of transfers) {
          prolongateFluidCells3D(parent.Q, parent.geom, newPatch.Q, ng, {
            slopeMode: this.reconstruction,
            numVars: ct ? NQ : NV,
            targetFineRange: {
              i0: 2 * range.pi0 - ng.box.i0 + ng.ng, i1: 2 * range.pi1 - ng.box.i0 + ng.ng,
              j0: 2 * range.pj0 - ng.box.j0 + ng.ng, j1: 2 * range.pj1 - ng.box.j0 + ng.ng,
              k0: 2 * range.pk0 - ng.box.k0 + ng.ng, k1: 2 * range.pk1 - ng.box.k0 + ng.ng,
            },
            realizability: {
              fineMetric: newPatch.metricCache,
              eos: this.eos,
              ...(ct ? {finePhi1: newPatch.Phi1, finePhi2: newPatch.Phi2, finePhi3: newPatch.Phi3} : {}),
            },
          })
        }
        for (const {oldPatch, og, i0, i1, j0, j1, k0, k1} of overlaps) {
          for (let gi = i0; gi < i1; gi++) {
            const ni = gi - ng.box.i0 + ng.ng, oi = gi - og.box.i0 + og.ng
            for (let gj = j0; gj < j1; gj++) {
              const nj = gj - ng.box.j0 + ng.ng, oj = gj - og.box.j0 + og.ng
              for (let gk = k0; gk < k1; gk++) {
                const nk = gk - ng.box.k0 + ng.ng, ok = gk - og.box.k0 + og.ng
                const nc = ng.cellIdx(ni, nj, nk), oc = og.cellIdx(oi, oj, ok)
                for (let m = 0; m < (ct ? NQ : NV); m++) newPatch.Q[m]![nc] = oldPatch.Q[m]![oc]!
              }
            }
          }
        }
        if (ct) syncCellMagneticFromFaces3D(newPatch.Phi1, newPatch.Phi2, newPatch.Phi3, newPatch.Q, ng)
        const rec = recoverPatchPrimitives3D(newPatch.Q, newPatch.P, ng, newPatch.metricCache, this.eos, {
          floors: this.floors,
          commit: true,
          coveredMask: newPatch.coveredMask,
        })
        floorCells += rec.floorCells
        recoveryFailures += rec.recoveryFailures
        maxRecoveryIterations = Math.max(maxRecoveryIterations, rec.maxIterations)
        for (let m = 0; m < NQ; m++) floorChange[m]! += rec.floorChange[m]!
      }
    }

    this.synchronizeCoarseFromFineAllLevels()
    for (let l = 1; l < this.levels.length; l++) this.clock.levelTime[l] = this.time
    this.floorCells += floorCells
    this.recoveryFailures += recoveryFailures
    this.maxRecoveryIterations = Math.max(this.maxRecoveryIterations, maxRecoveryIterations)
    for (let m = 0; m < NQ; m++) this.floorChange[m]! += floorChange[m]!
    const d = this.diagnostics()
    return {
      levels: d.levels,
      patchCount: d.patchCount,
      leafCells: d.leafCellCount,
      maxDivergenceB: d.maxDivergenceB,
    }
  }

  diagnostics(): MagneticAmrDiagnostics {
    const totals = this.compositeTotalsArray()
    const l1 = new Float64Array(NV)
    for (let l = 0; l < this.levels.length; l++) {
      for (const patch of this.levels[l]!) {
        const {geom, Q, coveredMask} = patch
        const {ng, cells: [n1, n2, n3], dV} = geom
        for (let i = 0; i < n1; i++) {
          for (let j = 0; j < n2; j++) {
            for (let k = 0; k < n3; k++) {
              const c = geom.cellIdx(i + ng, j + ng, k + ng)
              if (coveredMask[(i * n2 + j) * n3 + k]! === 0) {
                for (let m = 0; m < NQ; m++) l1[m]! += Math.abs(Q[m]![c]!) * dV
              }
              if (l === 0) {
                for (let m = NQ; m < NV; m++) l1[m]! += Math.abs(Q[m]![c]!) * dV
              }
            }
          }
        }
      }
    }

    const system = l1[0]! + l1[4]!
    const residual: number[] = []
    for (let m = 0; m < NV; m++) {
      const gSrc = m < NQ ? this.geomSourceIntegral[m]! : 0
      const eSrc = m < NQ ? this.extSourceIntegral[m]! : 0
      const flr = m < NQ ? this.floorChange[m]! : 0
      const expected = this.initialTotals[m]! - this.boundaryNet[m]! + gSrc + eSrc + flr
      const sysFloor = (m >= 1 && m <= 3 ? 1e-3 : 1e-13) * system
      const scale = Math.max(
        l1[m]!,
        Math.abs(this.initialTotals[m]!),
        Math.abs(this.boundaryNet[m]!),
        Math.abs(gSrc),
        Math.abs(eSrc),
        sysFloor,
        Number.MIN_VALUE,
      )
      residual.push((totals[m]! - expected) / scale)
    }

    const w = this.work[0]!, g = this.gScratch[0]!, p = this.pc
    let minRho = Infinity, minP = Infinity, maxW = 1, maxSigma = 0
    let maxDiv = 0, sumDiv2 = 0, leafCount = 0, patchCount = 0
    const perLevel: LevelDivergenceStats[] = []

    for (let l = 0; l < this.levels.length; l++) {
      let lMaxDiv = 0, lSum2 = 0, lLeaves = 0
      for (const patch of this.levels[l]!) {
        patchCount++
        const {geom, P, metricCache, coveredMask, Phi1, Phi2, Phi3} = patch
        const {ng, cells: [n1, n2, n3]} = geom
        const divStats = patchDivergenceStats3D(Phi1, Phi2, Phi3, geom, coveredMask)
        lMaxDiv = Math.max(lMaxDiv, divStats.maxDivB)
        lSum2 += divStats.l2DivB * divStats.l2DivB * divStats.cellCount
        lLeaves += divStats.cellCount

        for (let i = 0; i < n1; i++) {
          for (let j = 0; j < n2; j++) {
            for (let k = 0; k < n3; k++) {
              if (coveredMask[(i * n2 + j) * n3 + k]!) continue
              const c = geom.cellIdx(i + ng, j + ng, k + ng)
              metricCache.readCellMetric(c, g, false)
              p.rho = P[0]![c]!; p.p = P[1]![c]!
              p.v1 = P[2]![c]!; p.v2 = P[3]![c]!; p.v3 = P[4]![c]!
              p.b1 = P[5]![c]!; p.b2 = P[6]![c]!; p.b3 = P[7]![c]!
              minRho = Math.min(minRho, p.rho)
              minP = Math.min(minP, p.p)
              if (evaluateKerrFluid(p, g, this.eos, w)) {
                maxW = Math.max(maxW, w.W)
                maxSigma = Math.max(maxSigma, w.b2 / w.rhoh)
              }
            }
          }
        }
      }
      maxDiv = Math.max(maxDiv, lMaxDiv)
      sumDiv2 += lSum2
      leafCount += lLeaves
      perLevel.push({
        level: l,
        patchCount: this.levels[l]!.length,
        leafCells: lLeaves,
        maxDivB: lMaxDiv,
        l2DivB: lLeaves > 0 ? Math.sqrt(lSum2 / lLeaves) : 0,
      })
    }

    return {
      time: this.time,
      steps: this.steps,
      lastDt: this.lastDt,
      levels: this.levels.length,
      patchCount,
      leafCellCount: leafCount,
      totals: {
        mass: totals[0]!,
        momentum1: totals[1]!,
        momentum2: totals[2]!,
        momentum3: totals[3]!,
        energy: totals[4]!,
        fluxB1: totals[5]!,
        fluxB2: totals[6]!,
        fluxB3: totals[7]!,
      },
      budgetResidual: residual,
      radiationTotals: {
        energy: this.extSourceIntegral[4]!,
        momentum1: this.extSourceIntegral[1]!,
        momentum2: this.extSourceIntegral[2]!,
        momentum3: this.extSourceIntegral[3]!,
      },
      minDensity: minRho,
      minPressure: minP,
      maxLorentz: maxW,
      maxMagnetization: maxSigma,
      courant: this.courant,
      maxDivergenceB: maxDiv,
      l2DivergenceB: leafCount > 0 ? Math.sqrt(sumDiv2 / leafCount) : 0,
      perLevelDivergenceB: perLevel,
      floorCells: this.floorCells,
      recoveryFailures: this.recoveryFailures,
      maxRecoveryIterations: this.maxRecoveryIterations,
      refluxCount: this.refluxCount,
      curlCorrectionCount: this.curlCorrectionCount,
    }
  }
}
