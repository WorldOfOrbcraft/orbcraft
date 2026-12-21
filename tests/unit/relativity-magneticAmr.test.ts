import {expect, test} from 'bun:test'
import {
  cartesianKerrSchildMetric,
  comovingRadiationForce,
  idealGasEos3D,
  KerrFluid3D,
  KerrFluidError,
  minkowski3DMetric,
  primitiveToConserved3D,
  recoverPrimitive3D,
  sphericalKerrSchildMetric,
} from '../../src/physics/relativity'
import type {KerrFluidPrimitive} from '../../src/physics/relativity'
import {
  AmrCurlRefluxRegister3D,
  AmrFluxRefluxRegister3D,
  AmrMetricCache3D,
  AmrSubcycleClock,
  boxContains3D,
  boxesOverlap3D,
  buildCoveredMask3D,
  cellDivergenceFromFaces3D,
  computeCellConservationTotals3D,
  computeGrmhdErrorIndicators3D,
  createAmrBox3D,
  createPatchGeometry,
  discoverCoarseFineInterfaces,
  interpolateConservedInTime3D,
  interpolateFacesInTime3D,
  MagneticAmr3D,
  patchDivergenceStats3D,
  planRefinedBoxesFromTags3D,
  planSubcycleSteps,
  prolongateFluidCells3D,
  prolongateOuterFaceFlux2D,
  prolongateStaggeredPatch3D,
  reconstructInteriorFineFacesBalsara3D,
  recoverPatchPrimitives3D,
  restrictFaceFluxes3D,
  restrictFluidCells3D,
  syncCellMagneticFromFaces3D,
  validateProperNesting2to1,
} from '../../src/physics/relativity/magneticAmr'
import {lcg as rng} from '../fixtures/random'

const eos53 = idealGasEos3D(5 / 3)
const eos43 = idealGasEos3D(4 / 3)
const unitDomain = {x1: [0, 1] as [number, number], x2: [0, 1] as [number, number], x3: [0, 1] as [number, number]}

function fillVectorPotentialFaces(
  phi1: Float64Array,
  phi2: Float64Array,
  phi3: Float64Array,
  geom: ReturnType<typeof createPatchGeometry>,
  vecA: (x1: number, x2: number, x3: number) => readonly [number, number, number],
  withGhosts = false,
): void {
  const {ng, cells: [n1, n2, n3], dx: [dx1, dx2, dx3], nx1, nx2, nx3, totalCells} = geom
  const iStart = withGhosts ? 0 : ng
  const iEnd = withGhosts ? nx1 : ng + n1
  const jStart = withGhosts ? 0 : ng
  const jEnd = withGhosts ? nx2 : ng + n2
  const kStart = withGhosts ? 0 : ng
  const kEnd = withGhosts ? nx3 : ng + n3

  const a1 = new Float64Array(totalCells)
  const a2 = new Float64Array(totalCells)
  const a3 = new Float64Array(totalCells)
  for (let i = iStart; i <= iEnd; i++) {
    for (let j = jStart; j <= jEnd; j++) {
      for (let k = kStart; k <= kEnd; k++) {
        if (i < nx1 && j < nx2 && k < nx3) {
          const c = geom.cellIdx(i, j, k)
          if (i < iEnd) a1[c] = vecA(geom.x1c[i]!, geom.x2f[j]!, geom.x3f[k]!)[0]
          if (j < jEnd) a2[c] = vecA(geom.x1f[i]!, geom.x2c[j]!, geom.x3f[k]!)[1]
          if (k < kEnd) a3[c] = vecA(geom.x1f[i]!, geom.x2f[j]!, geom.x3c[k]!)[2]
        }
      }
    }
  }
  const limI = withGhosts ? nx1 - 1 : ng + n1
  const limJ = withGhosts ? nx2 - 1 : ng + n2
  const limK = withGhosts ? nx3 - 1 : ng + n3
  for (let i = iStart; i <= limI; i++) {
    for (let j = jStart; j < limJ; j++) {
      for (let k = kStart; k < limK; k++) {
        phi1[geom.f1Idx(i, j, k)] =
          (a3[geom.cellIdx(i, j + 1, k)]! - a3[geom.cellIdx(i, j, k)]!) / dx2
          - (a2[geom.cellIdx(i, j, k + 1)]! - a2[geom.cellIdx(i, j, k)]!) / dx3
      }
    }
  }
  for (let i = iStart; i < limI; i++) {
    for (let j = jStart; j <= limJ; j++) {
      for (let k = kStart; k < limK; k++) {
        phi2[geom.f2Idx(i, j, k)] =
          (a1[geom.cellIdx(i, j, k + 1)]! - a1[geom.cellIdx(i, j, k)]!) / dx3
          - (a3[geom.cellIdx(i + 1, j, k)]! - a3[geom.cellIdx(i, j, k)]!) / dx1
      }
    }
  }
  for (let i = iStart; i < limI; i++) {
    for (let j = jStart; j < limJ; j++) {
      for (let k = kStart; k <= limK; k++) {
        phi3[geom.f3Idx(i, j, k)] =
          (a2[geom.cellIdx(i + 1, j, k)]! - a2[geom.cellIdx(i, j, k)]!) / dx1
          - (a1[geom.cellIdx(i, j + 1, k)]! - a1[geom.cellIdx(i, j, k)]!) / dx2
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Block 1: Topology, 2:1 proper nesting, coarse-fine interface discovery & metric cache

test('Block 1: AMR topology validates 2:1 nesting, discovers coarse-fine faces/edges, and caches curved metrics', () => {
  const root = createAmrBox3D(0, 8, 0, 8, 0, 8)
  const l1 = createAmrBox3D(4, 12, 4, 12, 4, 12)
  const l2 = createAmrBox3D(10, 22, 10, 22, 10, 22)
  expect(boxesOverlap3D(root, l1)).toBe(true)
  expect(boxContains3D(createAmrBox3D(0, 16, 0, 16, 0, 16), l1)).toBe(true)

  // Valid 3-level hierarchy
  expect(() => validateProperNesting2to1([[root], [l1], [l2]], [8, 8, 8], [true, true, true])).not.toThrow()

  // Violates 2:1 nesting on level 2 (touches l1 boundary without 1-coarse-cell buffer)
  const l2Bad = createAmrBox3D(8, 20, 10, 22, 10, 22)
  expect(() => validateProperNesting2to1([[root], [l1], [l2Bad]], [8, 8, 8], [true, true, true])).toThrow(KerrFluidError)

  // Unaligned fine patch fails
  expect(() => createPatchGeometry(1, createAmrBox3D(3, 10, 4, 12, 4, 12), unitDomain, [8, 8, 8])).toThrow(KerrFluidError)

  const cGeom = createPatchGeometry(0, root, unitDomain, [8, 8, 8])
  const fGeom = createPatchGeometry(1, l1, unitDomain, [8, 8, 8])
  const {faces, edges} = discoverCoarseFineInterfaces(cGeom, [fGeom], [true, true, true])
  // l1 covers 4x4x4 coarse cells => 6 faces * 16 = 96 coarse-fine face pairs
  expect(faces.length).toBe(96)
  // 12 coarse cube edges * 4 + 6 faces * 24 face-interior edges = 192 shared boundary edges
  expect(edges.length).toBe(192)
  for (const e of edges) {
    expect(e.coarseFaces.some(f => !f.covered)).toBe(true)
    expect(e.coarseFaces.some(f => f.covered)).toBe(true)
  }

  // Curved Kerr-Schild metric cache
  const cache = new AmrMetricCache3D(fGeom, cartesianKerrSchildMetric(1, 0.85))
  const gSample = cache.copyCellMetric(0, 0, 0)
  expect(gSample.alpha).toBeGreaterThan(0)
  expect(gSample.alpha).toBeLessThan(1)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 2: Conservative cell prolongation & restriction with realizability slope damping

test('Block 2: cell prolongation & restriction conserve conserved integrals and damp non-realizable slopes', () => {
  const cDomain = {x1: [2.5, 4.5] as [number, number], x2: [-1, 1] as [number, number], x3: [-1, 1] as [number, number]}
  const cBox = createAmrBox3D(0, 6, 0, 6, 0, 6)
  const fBox = createAmrBox3D(2, 10, 2, 10, 2, 10)
  const cGeom = createPatchGeometry(0, cBox, cDomain, [6, 6, 6])
  const fGeom = createPatchGeometry(1, fBox, cDomain, [6, 6, 6])
  const metric = minkowski3DMetric()
  const fCache = new AmrMetricCache3D(fGeom, metric)
  const cCache = new AmrMetricCache3D(cGeom, metric)

  const cQ = Array.from({length: 8}, () => new Float64Array(cGeom.totalCells))
  const fQ = Array.from({length: 8}, () => new Float64Array(fGeom.totalCells))
  const g = cCache.copyCellMetric(0, 0, 0)

  // For a cold magnetic field, linearly prolonging energy and field separately can
  // put a child below its magnetic energy even when all coarse states are physical.
  for (let i = 0; i < cGeom.nx1; i++) {
    for (let j = 0; j < cGeom.nx2; j++) {
      for (let k = 0; k < cGeom.nx3; k++) {
        const c = cGeom.cellIdx(i, j, k)
        cCache.readCellMetric(c, g, false)
        const sg = cCache.cellSqrtGamma(c)
        const x = cGeom.x1c[i]!
        const prim: KerrFluidPrimitive = {
          rho: 1,
          p: 0.0001,
          v1: 0,
          v2: 0,
          v3: 0,
          b1: 0,
          b2: 0.5 + 1.5 * (x - 2.5),
          b3: 0,
        }
        const u = primitiveToConserved3D(prim, g, eos53)
        cQ[0]![c] = sg * u.D
        cQ[1]![c] = sg * u.s1; cQ[2]![c] = sg * u.s2; cQ[3]![c] = sg * u.s3
        cQ[4]![c] = sg * u.e
        cQ[5]![c] = sg * u.b1; cQ[6]![c] = sg * u.b2; cQ[7]![c] = sg * u.b3
      }
    }
  }

  const report = prolongateFluidCells3D(cQ, cGeom, fQ, fGeom, {
    slopeMode: 'mc',
    numVars: 8,
    realizability: {fineMetric: fCache, eos: eos53},
  })
  expect(report.cellsWritten).toBe(512)
  expect(report.slopeDampedParents).toBeGreaterThan(0)
  expect(report.unrealizableParents).toBe(0)

  // Every prolonged fine child must be physically recoverable
  const gf = fCache.copyCellMetric(0, 0, 0)
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      for (let k = 0; k < 8; k++) {
        const fc = fGeom.cellIdx(i + fGeom.ng, j + fGeom.ng, k + fGeom.ng)
        fCache.readCellMetric(fc, gf, false)
        const sg = fCache.cellSqrtGamma(fc)
        const rec = recoverPrimitive3D({
          D: fQ[0]![fc]! / sg, s1: fQ[1]![fc]! / sg, s2: fQ[2]![fc]! / sg, s3: fQ[3]![fc]! / sg,
          e: fQ[4]![fc]! / sg, b1: fQ[5]![fc]! / sg, b2: fQ[6]![fc]! / sg, b3: fQ[7]![fc]! / sg,
        }, gf, eos53)
        expect(rec.ok).toBe(true)
      }
    }
  }

  // Exact volume integral preservation under prolongation -> restriction round trip
  const cBefore = computeCellConservationTotals3D(cQ, cGeom)
  const fTotals = computeCellConservationTotals3D(fQ, fGeom)
  const mask = buildCoveredMask3D(cGeom, [fBox])
  const cUncovered = computeCellConservationTotals3D(cQ, cGeom, mask)
  for (let m = 0; m < 8; m++) {
    expect(cUncovered[m]! + fTotals[m]!).toBeCloseTo(cBefore[m]!, 13)
  }

  restrictFluidCells3D(cQ, cGeom, fQ, fGeom, 8)
  const cAfter = computeCellConservationTotals3D(cQ, cGeom)
  for (let m = 0; m < 8; m++) {
    expect(cAfter[m]!).toBeCloseTo(cBefore[m]!, 13)
  }

  // An imposed face field can make even conservative constant injection inadmissible.
  // Every child must still be populated so a caller can apply and budget recovery floors.
  for (const q of fQ) q.fill(Number.NaN)
  const fallback = prolongateFluidCells3D(cQ, cGeom, fQ, fGeom, {
    numVars: 8,
    realizability: {
      fineMetric: fCache,
      eos: eos53,
      finePhi1: new Float64Array((fGeom.nx1 + 1) * fGeom.nx2 * fGeom.nx3).fill(100),
      finePhi2: new Float64Array(fGeom.nx1 * (fGeom.nx2 + 1) * fGeom.nx3),
      finePhi3: new Float64Array(fGeom.nx1 * fGeom.nx2 * (fGeom.nx3 + 1)),
    },
  })
  expect(fallback.unrealizableParents).toBe(64)
  const fallbackTotals = computeCellConservationTotals3D(fQ, fGeom)
  for (let m = 0; m < 8; m++) {
    expect(cUncovered[m]! + fallbackTotals[m]!).toBeCloseTo(cBefore[m]!, 13)
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 3 & Block 4: Balsara (2001) divergence-preserving face prolongation and 4-to-1 restriction

test('Blocks 3 & 4: Balsara face prolongation and 4-to-1 restriction preserve divB = 0 and linear/curl fields', () => {
  const domain = {x1: [-1, 1] as [number, number], x2: [-0.7, 1.4] as [number, number], x3: [0.5, 2.5] as [number, number]}
  const cBox = createAmrBox3D(0, 6, 0, 6, 0, 6)
  const fBox = createAmrBox3D(2, 10, 2, 10, 2, 10)
  const cGeom = createPatchGeometry(0, cBox, domain, [6, 6, 6])
  const fGeom = createPatchGeometry(1, fBox, domain, [6, 6, 6])

  const cPhi1 = new Float64Array((cGeom.nx1 + 1) * cGeom.nx2 * cGeom.nx3)
  const cPhi2 = new Float64Array(cGeom.nx1 * (cGeom.nx2 + 1) * cGeom.nx3)
  const cPhi3 = new Float64Array(cGeom.nx1 * cGeom.nx2 * (cGeom.nx3 + 1))

  // Non-linear smooth vector potential A_i on coarse grid (including ghosts for transverse slopes)
  const vecA = (x: number, y: number, z: number): readonly [number, number, number] => [
    Math.sin(1.7 * y) * Math.cos(1.3 * z) + 0.2 * y * z,
    Math.cos(1.5 * x) * Math.sin(1.1 * z) - 0.15 * x * z,
    Math.sin(1.2 * x + 0.8 * y) + 0.1 * x * x * y,
  ]
  fillVectorPotentialFaces(cPhi1, cPhi2, cPhi3, cGeom, vecA, true)
  expect(patchDivergenceStats3D(cPhi1, cPhi2, cPhi3, cGeom).maxDivB).toBeLessThan(1e-13)

  const fPhi1 = new Float64Array((fGeom.nx1 + 1) * fGeom.nx2 * fGeom.nx3)
  const fPhi2 = new Float64Array(fGeom.nx1 * (fGeom.nx2 + 1) * fGeom.nx3)
  const fPhi3 = new Float64Array(fGeom.nx1 * fGeom.nx2 * (fGeom.nx3 + 1))

  prolongateStaggeredPatch3D(cPhi1, cPhi2, cPhi3, cGeom, fPhi1, fPhi2, fPhi3, fGeom, {slopeMode: 'mc'})
  const fDiv = patchDivergenceStats3D(fPhi1, fPhi2, fPhi3, fGeom)
  expect(fDiv.maxDivB).toBeLessThan(1e-13)

  // Standalone linear divergence-free field check in reconstructInteriorFineFacesBalsara3D:
  // B1 = 2 + 0.5*x - 0.3*y + 0.7*z, B2 = -1 - 0.2*y + 0.4*x, B3 = 0.5 - 0.3*z + 0.1*y (div B = 0.5 - 0.2 - 0.3 = 0)
  const fineDx = [0.2, 0.35, 0.5] as const
  const [h1, h2, h3] = fineDx
  const b1Fn = (x: number, y: number, z: number) => 2 + 0.5 * x - 0.3 * y + 0.7 * z
  const b2Fn = (x: number, y: number, z: number) => -1 - 0.2 * y + 0.4 * x
  const b3Fn = (_x: number, y: number, z: number) => 0.5 - 0.3 * z + 0.1 * y
  const outer = {
    x1Low: [b1Fn(-h1, -h2 / 2, -h3 / 2), b1Fn(-h1, h2 / 2, -h3 / 2), b1Fn(-h1, -h2 / 2, h3 / 2), b1Fn(-h1, h2 / 2, h3 / 2)] as const,
    x1High: [b1Fn(h1, -h2 / 2, -h3 / 2), b1Fn(h1, h2 / 2, -h3 / 2), b1Fn(h1, -h2 / 2, h3 / 2), b1Fn(h1, h2 / 2, h3 / 2)] as const,
    x2Low: [b2Fn(-h1 / 2, -h2, -h3 / 2), b2Fn(h1 / 2, -h2, -h3 / 2), b2Fn(-h1 / 2, -h2, h3 / 2), b2Fn(h1 / 2, -h2, h3 / 2)] as const,
    x2High: [b2Fn(-h1 / 2, h2, -h3 / 2), b2Fn(h1 / 2, h2, -h3 / 2), b2Fn(-h1 / 2, h2, h3 / 2), b2Fn(h1 / 2, h2, h3 / 2)] as const,
    x3Low: [b3Fn(-h1 / 2, -h2 / 2, -h3), b3Fn(h1 / 2, -h2 / 2, -h3), b3Fn(-h1 / 2, h2 / 2, -h3), b3Fn(h1 / 2, h2 / 2, -h3)] as const,
    x3High: [b3Fn(-h1 / 2, -h2 / 2, h3), b3Fn(h1 / 2, -h2 / 2, h3), b3Fn(-h1 / 2, h2 / 2, h3), b3Fn(h1 / 2, h2 / 2, h3)] as const,
  }
  const mid = reconstructInteriorFineFacesBalsara3D(outer, fineDx)
  const expectedMid1 = [b1Fn(0, -h2 / 2, -h3 / 2), b1Fn(0, h2 / 2, -h3 / 2), b1Fn(0, -h2 / 2, h3 / 2), b1Fn(0, h2 / 2, h3 / 2)]
  for (let idx = 0; idx < 4; idx++) {
    expect(mid.x1Mid[idx]!).toBeCloseTo(expectedMid1[idx]!, 13)
  }

  // Also test outer face helper & 4-to-1 restriction back to coarse
  const q4 = prolongateOuterFaceFlux2D(1.5, 1.1, 1.9, 1.3, 1.7, 'mc')
  expect(0.25 * (q4[0] + q4[1] + q4[2] + q4[3])).toBeCloseTo(1.5, 14)

  const res = restrictFaceFluxes3D(cPhi1, cPhi2, cPhi3, cGeom, fPhi1, fPhi2, fPhi3, fGeom)
  expect(res.facesRestricted).toBeGreaterThan(0)
  expect(res.maxFaceMismatch).toBeLessThan(1e-13)
  expect(patchDivergenceStats3D(cPhi1, cPhi2, cPhi3, cGeom).maxDivB).toBeLessThan(1e-13)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 5 & Block 6: Hydrodynamic flux reflux and CT edge-EMF curl reflux

test('Blocks 5 & 6: flux reflux conserves fluid integrals and curl reflux restores coarse divB = 0', () => {
  const next = rng(42)
  const cBox = createAmrBox3D(0, 6, 0, 6, 0, 6)
  const fBox = createAmrBox3D(4, 8, 4, 8, 4, 8)
  const cGeom = createPatchGeometry(0, cBox, unitDomain, [6, 6, 6])
  const fGeom = createPatchGeometry(1, fBox, unitDomain, [6, 6, 6])
  const {faces, edges} = discoverCoarseFineInterfaces(cGeom, [fGeom], [false, false, false])

  // Test Block 5: Flux reflux register exact conservation
  const fluxReg = new AmrFluxRefluxRegister3D(faces, 5)
  const cQ = Array.from({length: 5}, () => new Float64Array(cGeom.totalCells).fill(2.0))
  const fQ = Array.from({length: 5}, () => new Float64Array(fGeom.totalCells).fill(2.0))
  const mask = buildCoveredMask3D(cGeom, [fBox])
  const before = computeCellConservationTotals3D(cQ, cGeom, mask)
  const fBefore = computeCellConservationTotals3D(fQ, fGeom)
  const initTotal = Array.from({length: 5}, (_, m) => before[m]! + fBefore[m]!)

  const dtC = 0.1
  const cArea = cGeom.dx[1] * cGeom.dx[2]
  const fArea = fGeom.dx[1] * fGeom.dx[2]
  const tmpFlux = new Float64Array(5)

  for (let fIdx = 0; fIdx < faces.length; fIdx++) {
    const pair = faces[fIdx]!
    for (let m = 0; m < 5; m++) tmpFlux[m] = 0.5 + 0.3 * (next() - 0.5)
    fluxReg.recordCoarseFlux(fIdx, dtC, cArea, tmpFlux, 0)
    // Coarse cell gets -normalSign * dtC * cArea * F_C / dV_C
    const [ci, cj, ck] = pair.coarseCell
    const cc = cGeom.cellIdx(ci + cGeom.ng, cj + cGeom.ng, ck + cGeom.ng)
    for (let m = 0; m < 5; m++) cQ[m]![cc]! -= pair.normalSign * dtC * cArea * tmpFlux[m]! / cGeom.dV

    // Fine cells get 2 substeps with perturbed fine fluxes
    for (let sub = 0; sub < 2; sub++) {
      for (const [fi, fj, fk] of pair.fineFaces) {
        for (let m = 0; m < 5; m++) tmpFlux[m] = 0.6 + 0.4 * (next() - 0.5)
        fluxReg.accumulateFineFlux(fIdx, 0.5 * dtC, fArea, tmpFlux, 0)
        const adjFi = pair.normalSign === 1 ? fi : fi - 1
        const adjFj = pair.normalSign === 1 ? fj : fj - 1
        const adjFk = pair.normalSign === 1 ? fk : fk - 1
        const fci = pair.axis === 0 ? adjFi : fi
        const fcj = pair.axis === 1 ? adjFj : fj
        const fck = pair.axis === 2 ? adjFk : fk
        const fc = fGeom.cellIdx(fci + fGeom.ng, fcj + fGeom.ng, fck + fGeom.ng)
        for (let m = 0; m < 5; m++) fQ[m]![fc]! += pair.normalSign * 0.5 * dtC * fArea * tmpFlux[m]! / fGeom.dV
      }
    }
  }

  fluxReg.applyReflux([cQ], [cGeom])
  const afterC = computeCellConservationTotals3D(cQ, cGeom, mask)
  const afterF = computeCellConservationTotals3D(fQ, fGeom)
  for (let m = 0; m < 5; m++) {
    expect(afterC[m]! + afterF[m]!).toBeCloseTo(initTotal[m]!, 13)
  }

  // Test Block 6: CT edge-EMF curl correction register restores divB = 0 on coarse grid
  const curlReg = new AmrCurlRefluxRegister3D(edges)
  const cPhi1 = new Float64Array((cGeom.nx1 + 1) * cGeom.nx2 * cGeom.nx3)
  const cPhi2 = new Float64Array(cGeom.nx1 * (cGeom.nx2 + 1) * cGeom.nx3)
  const cPhi3 = new Float64Array(cGeom.nx1 * cGeom.nx2 * (cGeom.nx3 + 1))
  const fPhi1 = new Float64Array((fGeom.nx1 + 1) * fGeom.nx2 * fGeom.nx3)
  const fPhi2 = new Float64Array(fGeom.nx1 * (fGeom.nx2 + 1) * fGeom.nx3)
  const fPhi3 = new Float64Array(fGeom.nx1 * fGeom.nx2 * (fGeom.nx3 + 1))

  const cEmf1 = new Float64Array(cGeom.totalCells)
  const cEmf2 = new Float64Array(cGeom.totalCells)
  const cEmf3 = new Float64Array(cGeom.totalCells)
  const fEmf1 = new Float64Array(fGeom.totalCells)
  const fEmf2 = new Float64Array(fGeom.totalCells)
  const fEmf3 = new Float64Array(fGeom.totalCells)

  // Fill arbitrary random EMFs on coarse and fine grids
  for (let i = 0; i < cEmf1.length; i++) {
    cEmf1[i] = next() - 0.5; cEmf2[i] = next() - 0.5; cEmf3[i] = next() - 0.5
  }
  for (let i = 0; i < fEmf1.length; i++) {
    fEmf1[i] = next() - 0.5; fEmf2[i] = next() - 0.5; fEmf3[i] = next() - 0.5
  }

  // Evolve coarse faces by -dt * curl(cEmf)
  const [cdx1, cdx2, cdx3] = cGeom.dx
  for (let i = cGeom.ng; i <= cGeom.ng + cGeom.cells[0]; i++) {
    for (let j = cGeom.ng; j < cGeom.ng + cGeom.cells[1]; j++) {
      for (let k = cGeom.ng; k < cGeom.ng + cGeom.cells[2]; k++) {
        cPhi1[cGeom.f1Idx(i, j, k)] += dtC * (
          -(cEmf3[cGeom.cellIdx(i, j + 1, k)]! - cEmf3[cGeom.cellIdx(i, j, k)]!) / cdx2
          + (cEmf2[cGeom.cellIdx(i, j, k + 1)]! - cEmf2[cGeom.cellIdx(i, j, k)]!) / cdx3
        )
      }
    }
  }
  for (let i = cGeom.ng; i < cGeom.ng + cGeom.cells[0]; i++) {
    for (let j = cGeom.ng; j <= cGeom.ng + cGeom.cells[1]; j++) {
      for (let k = cGeom.ng; k < cGeom.ng + cGeom.cells[2]; k++) {
        cPhi2[cGeom.f2Idx(i, j, k)] += dtC * (
          (cEmf3[cGeom.cellIdx(i + 1, j, k)]! - cEmf3[cGeom.cellIdx(i, j, k)]!) / cdx1
          - (cEmf1[cGeom.cellIdx(i, j, k + 1)]! - cEmf1[cGeom.cellIdx(i, j, k)]!) / cdx3
        )
      }
    }
  }
  for (let i = cGeom.ng; i < cGeom.ng + cGeom.cells[0]; i++) {
    for (let j = cGeom.ng; j < cGeom.ng + cGeom.cells[1]; j++) {
      for (let k = cGeom.ng; k <= cGeom.ng + cGeom.cells[2]; k++) {
        cPhi3[cGeom.f3Idx(i, j, k)] += dtC * (
          -(cEmf2[cGeom.cellIdx(i + 1, j, k)]! - cEmf2[cGeom.cellIdx(i, j, k)]!) / cdx1
          + (cEmf1[cGeom.cellIdx(i, j + 1, k)]! - cEmf1[cGeom.cellIdx(i, j, k)]!) / cdx2
        )
      }
    }
  }

  // Evolve fine faces by -dt * curl(fEmf)
  const [fdx1, fdx2, fdx3] = fGeom.dx
  for (let i = fGeom.ng; i <= fGeom.ng + fGeom.cells[0]; i++) {
    for (let j = fGeom.ng; j < fGeom.ng + fGeom.cells[1]; j++) {
      for (let k = fGeom.ng; k < fGeom.ng + fGeom.cells[2]; k++) {
        fPhi1[fGeom.f1Idx(i, j, k)] += dtC * (
          -(fEmf3[fGeom.cellIdx(i, j + 1, k)]! - fEmf3[fGeom.cellIdx(i, j, k)]!) / fdx2
          + (fEmf2[fGeom.cellIdx(i, j, k + 1)]! - fEmf2[fGeom.cellIdx(i, j, k)]!) / fdx3
        )
      }
    }
  }
  for (let i = fGeom.ng; i < fGeom.ng + fGeom.cells[0]; i++) {
    for (let j = fGeom.ng; j <= fGeom.ng + fGeom.cells[1]; j++) {
      for (let k = fGeom.ng; k < fGeom.ng + fGeom.cells[2]; k++) {
        fPhi2[fGeom.f2Idx(i, j, k)] += dtC * (
          (fEmf3[fGeom.cellIdx(i + 1, j, k)]! - fEmf3[fGeom.cellIdx(i, j, k)]!) / fdx1
          - (fEmf1[fGeom.cellIdx(i, j, k + 1)]! - fEmf1[fGeom.cellIdx(i, j, k)]!) / fdx3
        )
      }
    }
  }
  for (let i = fGeom.ng; i < fGeom.ng + fGeom.cells[0]; i++) {
    for (let j = fGeom.ng; j < fGeom.ng + fGeom.cells[1]; j++) {
      for (let k = fGeom.ng; k <= fGeom.ng + fGeom.cells[2]; k++) {
        fPhi3[fGeom.f3Idx(i, j, k)] += dtC * (
          -(fEmf2[fGeom.cellIdx(i + 1, j, k)]! - fEmf2[fGeom.cellIdx(i, j, k)]!) / fdx1
          + (fEmf1[fGeom.cellIdx(i, j + 1, k)]! - fEmf1[fGeom.cellIdx(i, j, k)]!) / fdx2
        )
      }
    }
  }

  for (let eIdx = 0; eIdx < edges.length; eIdx++) {
    const pair = edges[eIdx]!
    const [ie, je, ke] = pair.coarseEdge
    const cc = cGeom.cellIdx(ie + cGeom.ng, je + cGeom.ng, ke + cGeom.ng)
    const cVal = pair.edgeAxis === 0 ? cEmf1[cc]! : pair.edgeAxis === 1 ? cEmf2[cc]! : cEmf3[cc]!
    curlReg.recordCoarseEmf(eIdx, dtC, cVal)

    const [e0, e1] = pair.fineEdges
    const fc0 = fGeom.cellIdx(e0[0] + fGeom.ng, e0[1] + fGeom.ng, e0[2] + fGeom.ng)
    const fc1 = fGeom.cellIdx(e1[0] + fGeom.ng, e1[1] + fGeom.ng, e1[2] + fGeom.ng)
    const fArr = pair.edgeAxis === 0 ? fEmf1 : pair.edgeAxis === 1 ? fEmf2 : fEmf3
    curlReg.accumulateFineEmf(eIdx, dtC, fArr[fc0]!, fArr[fc1]!)
  }

  // Restrict fine faces onto covered coarse faces -> WITHOUT curl correction, uncovered coarse cells have large divB!
  restrictFaceFluxes3D(cPhi1, cPhi2, cPhi3, cGeom, fPhi1, fPhi2, fPhi3, fGeom)
  const divWithoutCurl = patchDivergenceStats3D(cPhi1, cPhi2, cPhi3, cGeom).maxDivB
  expect(divWithoutCurl).toBeGreaterThan(1e-2)

  // WITH curl correction, EVERY coarse cell (covered and uncovered) returns to divB = 0!
  const curlRep = curlReg.applyCurlCorrection([cPhi1], [cPhi2], [cPhi3], [cGeom])
  expect(curlRep.uncoveredFacesCorrected).toBeGreaterThan(0)
  const divWithCurl = patchDivergenceStats3D(cPhi1, cPhi2, cPhi3, cGeom).maxDivB
  expect(divWithCurl).toBeLessThan(1e-13)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 7: Time subcycling & divergence-preserving temporal interpolation

test('Block 7: subcycling plans CFL-safe substeps and temporal interpolation preserves divB = 0', () => {
  const plan = planSubcycleSteps(1.0, 0.2, 0.075, 2)
  expect(plan.substeps).toBe(3)
  expect(plan.dtFine).toBeCloseTo(0.2 / 3, 14)
  expect(plan.coarseTimeEnd).toBeCloseTo(1.2, 14)
  expect(plan.substepStarts.length).toBe(3)

  const clock = new AmrSubcycleClock(3)
  clock.advanceLevel(0, 0.2)
  for (let s = 0; s < 3; s++) clock.advanceLevel(1, plan.dtFine)
  expect(clock.maxTimeSkew(2)).toBeLessThan(1e-14)

  const geom = createPatchGeometry(0, createAmrBox3D(0, 4, 0, 4, 0, 4), unitDomain, [4, 4, 4])
  const a1 = new Float64Array((geom.nx1 + 1) * geom.nx2 * geom.nx3)
  const a2 = new Float64Array(geom.nx1 * (geom.nx2 + 1) * geom.nx3)
  const a3 = new Float64Array(geom.nx1 * geom.nx2 * (geom.nx3 + 1))
  const b1 = new Float64Array(a1.length), b2 = new Float64Array(a2.length), b3 = new Float64Array(a3.length)
  const o1 = new Float64Array(a1.length), o2 = new Float64Array(a2.length), o3 = new Float64Array(a3.length)
  fillVectorPotentialFaces(a1, a2, a3, geom, (x, y, z) => [Math.sin(x + y), Math.cos(y - z), x * z])
  fillVectorPotentialFaces(b1, b2, b3, geom, (x, y, z) => [Math.cos(2 * y), Math.sin(3 * z), y * y * x])
  interpolateFacesInTime3D(a1, a2, a3, b1, b2, b3, 0.37, o1, o2, o3)
  expect(patchDivergenceStats3D(o1, o2, o3, geom).maxDivB).toBeLessThan(1e-13)

  const q0 = [new Float64Array([1, 2]), new Float64Array([4, 6])]
  const q1 = [new Float64Array([3, 4]), new Float64Array([8, 10])]
  const qo = [new Float64Array(2), new Float64Array(2)]
  interpolateConservedInTime3D(q0, q1, 0.25, qo, 2)
  expect(qo[0]![0]).toBeCloseTo(1.5, 14)
  expect(qo[1]![1]).toBeCloseTo(7.0, 14)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 8: Guarded physical primitive recovery & divergence-safe floors

test('Block 8: physical recovery applies divergence-safe floors and tracks exact floorChange budget', () => {
  const domain = {x1: [2.2, 4.2] as [number, number], x2: [0.8, 1.8] as [number, number], x3: [0, 1] as [number, number]}
  const box = createAmrBox3D(0, 4, 0, 4, 0, 4)
  const geom = createPatchGeometry(0, box, domain, [4, 4, 4])
  const metric = sphericalKerrSchildMetric(1, 0.9)
  const cache = new AmrMetricCache3D(geom, metric)

  const q = Array.from({length: 8}, () => new Float64Array(geom.totalCells))
  const p = Array.from({length: 8}, () => new Float64Array(geom.totalCells))
  const phi1 = new Float64Array((geom.nx1 + 1) * geom.nx2 * geom.nx3)
  const phi2 = new Float64Array(geom.nx1 * (geom.nx2 + 1) * geom.nx3)
  const phi3 = new Float64Array(geom.nx1 * geom.nx2 * (geom.nx3 + 1))

  fillVectorPotentialFaces(phi1, phi2, phi3, geom, (_r, th) => [0, 0, -0.2 * Math.cos(th)])
  syncCellMagneticFromFaces3D(phi1, phi2, phi3, q, geom)

  const g = cache.copyCellMetric(0, 0, 0)
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      for (let k = 0; k < 4; k++) {
        const c = geom.cellIdx(i + geom.ng, j + geom.ng, k + geom.ng)
        cache.readCellMetric(c, g, false)
        const sg = cache.cellSqrtGamma(c)
        const prim: KerrFluidPrimitive = {
          rho: i === 0 ? 1e-6 : 1.0,
          p: i === 0 ? 1e-7 : 0.2,
          v1: i === 1 ? 0.62 : 0.1,
          v2: 0.05,
          v3: 0.02,
          b1: q[5]![c]! / sg,
          b2: q[6]![c]! / sg,
          b3: q[7]![c]! / sg,
        }
        const u = primitiveToConserved3D(prim, g, eos43)
        q[0]![c] = sg * u.D
        q[1]![c] = sg * u.s1; q[2]![c] = sg * u.s2; q[3]![c] = sg * u.s3
        q[4]![c] = sg * u.e
      }
    }
  }

  // Inject an unrecoverable cell at (2, 2, 2) to test floor fallback
  const badC = geom.cellIdx(2 + geom.ng, 2 + geom.ng, 2 + geom.ng)
  q[4]![badC] = -10.0

  // Without floors -> throws recovery-failed
  expect(() => recoverPatchPrimitives3D(q, p, geom, cache, eos43)).toThrow(KerrFluidError)

  const beforeTotals = computeCellConservationTotals3D(q, geom)
  const rep = recoverPatchPrimitives3D(q, p, geom, cache, eos43, {
    floors: {density: 1e-3, pressure: 1e-4, maxLorentz: 3.0},
    commit: true,
  })
  const afterTotals = computeCellConservationTotals3D(q, geom)

  expect(rep.floorCells).toBeGreaterThan(0)
  expect(rep.recoveryFailures).toBe(1)
  for (let m = 0; m < 5; m++) {
    expect(afterTotals[m]! - beforeTotals[m]!).toBeCloseTo(rep.floorChange[m]!, 12)
  }
  // B must remain untouched -> divB remains machine zero
  expect(patchDivergenceStats3D(phi1, phi2, phi3, geom).maxDivB).toBeLessThan(1e-13)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 9: Multi-physics GRMHD error tagging & 2:1 box clustering

test('Block 9: error tagging detects localized magnetic blast and produces non-overlapping 2:1 boxes', () => {
  const geom = createPatchGeometry(0, createAmrBox3D(0, 12, 0, 12, 0, 12), unitDomain, [12, 12, 12])
  const cache = new AmrMetricCache3D(geom, minkowski3DMetric())
  const p = Array.from({length: 8}, () => new Float64Array(geom.totalCells))

  for (let i = 0; i < geom.nx1; i++) {
    for (let j = 0; j < geom.nx2; j++) {
      for (let k = 0; k < geom.nx3; k++) {
        const c = geom.cellIdx(i, j, k)
        const r2 = (geom.x1c[i]! - 0.5) ** 2 + (geom.x2c[j]! - 0.5) ** 2 + (geom.x3c[k]! - 0.5) ** 2
        const bump = Math.exp(-90 * r2)
        p[0]![c] = 1 + 4 * bump
        p[1]![c] = 0.5 + 3 * bump
        p[2]![c] = 0.2 * bump
        p[5]![c] = 0.1
        p[6]![c] = 0.8 * bump
        p[7]![c] = 0.1
      }
    }
  }

  const tagRep = computeGrmhdErrorIndicators3D(p, geom, cache, eos53, {
    refineAbove: 0.25,
    coarsenBelow: 0.05,
  })
  expect(tagRep.refineCount).toBeGreaterThan(0)
  expect(tagRep.coarsenCount).toBeGreaterThan(0)

  const boxes = planRefinedBoxesFromTags3D(tagRep.taggedMask, geom, [true, true, true], {bufferCells: 1})
  expect(boxes.length).toBeGreaterThan(0)
  expect(() => validateProperNesting2to1([[geom.box], boxes], [12, 12, 12], [true, true, true])).not.toThrow()
  // Center must be refined
  const hasCenter = boxes.some(b => 12 >= b.i0 && 12 < b.i1 && 12 >= b.j0 && 12 < b.j1 && 12 >= b.k0 && 12 < b.k1)
  expect(hasCenter).toBe(true)
})

// ---------------------------------------------------------------------------------------------------------------------
// Block 10: Integrated multi-level 3D GRMHD AMR validation

test('Block 10a: single-level MagneticAmr3D matches KerrFluid3D on curved Kerr-Schild metric', () => {
  const metric = cartesianKerrSchildMetric(1, 0.7)
  const domain = {x1: [2.5, 4.5] as [number, number], x2: [-1, 1] as [number, number], x3: [-1, 1] as [number, number]}
  const cells: [number, number, number] = [6, 6, 6]
  const fluidFn = (x: number, y: number, z: number) => ({
    rho: 1.2 + 0.1 * Math.sin(x + y),
    p: 0.3 + 0.05 * Math.cos(z),
    v1: 0.12,
    v2: -0.05,
    v3: 0.08,
  })
  const vecA = (x: number, y: number, z: number): readonly [number, number, number] => [
    0.05 * Math.sin(y),
    0.06 * Math.cos(z),
    0.08 * Math.sin(x + y),
  ]

  const ref = new KerrFluid3D({metric, eos: eos43, domain, cells, cfl: 0.35, integrator: 'rk2'})
  ref.initializeWithVectorPotential(fluidFn, vecA)
  const amr = new MagneticAmr3D({metric, eos: eos43, domain, baseCells: cells, cfl: 0.35, integrator: 'rk2', maxLevel: 0})
  amr.initializeWithVectorPotential(fluidFn, vecA)

  const dt = ref.stableStep()
  expect(amr.stableStep()).toBeCloseTo(dt, 14)
  ref.step(dt)
  amr.step(dt)

  const rd = ref.diagnostics()
  const ad = amr.diagnostics()
  expect(ad.maxDivergenceB).toBeLessThan(1e-13)
  expect(ad.totals.mass).toBeCloseTo(rd.totals.mass, 13)
  expect(ad.totals.energy).toBeCloseTo(rd.totals.energy, 13)
  expect(ad.totals.momentum1).toBeCloseTo(rd.totals.momentum1, 13)
  expect(ad.totals.fluxB1).toBeCloseTo(rd.totals.fluxB1, 13)
  for (let m = 0; m < 8; m++) expect(Math.abs(ad.budgetResidual[m]!)).toBeLessThan(1e-12)
})

test('Block 10b: 3-level subcycled 3D GRMHD AMR conserves all 8 variables and keeps divB = 0 across levels', () => {
  const metric = minkowski3DMetric()
  const periodic = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const l1 = createAmrBox3D(4, 12, 4, 12, 4, 12)
  const l2 = createAmrBox3D(10, 22, 10, 22, 10, 22)

  const amr = new MagneticAmr3D({
    metric,
    eos: eos53,
    domain: unitDomain,
    baseCells: [8, 8, 8],
    boundary: {x1: periodic, x2: periodic, x3: periodic},
    integrator: 'rk2',
    divergenceControl: 'uct',
    cfl: 0.35,
    maxLevel: 2,
    subcycleRatio: 2,
    initialBoxes: [[l1], [l2]],
  })

  amr.initializeWithVectorPotential(
    (x, y, z) => {
      const r2 = (x - 0.5) ** 2 + (y - 0.5) ** 2 + (z - 0.5) ** 2
      const pulse = Math.exp(-35 * r2)
      return {
        rho: 1.0 + 0.8 * pulse,
        p: 0.4 + 0.5 * pulse,
        v1: 0.15,
        v2: 0.1,
        v3: -0.08,
      }
    },
    (x, y, z) => [
      0.04 * Math.sin(2 * Math.PI * y) * Math.cos(2 * Math.PI * z),
      0.04 * Math.sin(2 * Math.PI * z),
      0.05 * Math.cos(2 * Math.PI * x),
    ],
  )

  expect(amr.diagnostics().maxDivergenceB).toBeLessThan(1e-13)
  for (let step = 0; step < 3; step++) amr.step()

  const d = amr.diagnostics()
  expect(d.levels).toBe(3)
  expect(d.refluxCount).toBeGreaterThan(0)
  expect(d.curlCorrectionCount).toBeGreaterThan(0)
  expect(d.maxDivergenceB).toBeLessThan(1e-12)
  for (const lvlStats of d.perLevelDivergenceB) {
    expect(lvlStats.maxDivB).toBeLessThan(1e-12)
  }
  for (let m = 0; m < 8; m++) {
    expect(Math.abs(d.budgetResidual[m]!)).toBeLessThan(1e-11)
  }
})

test('Block 10c: curved Kerr-Schild 2-level AMR with radiation cooling/drag and open boundaries conserves budget & divB', () => {
  const metric = cartesianKerrSchildMetric(1, 0.85)
  const domain = {x1: [2.6, 5.0] as [number, number], x2: [-1.2, 1.2] as [number, number], x3: [-1.2, 1.2] as [number, number]}
  const amr = new MagneticAmr3D({
    metric,
    eos: eos43,
    domain,
    baseCells: [6, 6, 6],
    integrator: 'rk2',
    divergenceControl: 'uct',
    cfl: 0.35,
    maxLevel: 1,
    subcycleRatio: 2,
    floors: {density: 1e-4, pressure: 1e-5},
    initialBoxes: [[createAmrBox3D(2, 10, 2, 10, 2, 10)]],
    externalSource(ctx, out) {
      comovingRadiationForce(-0.08 * ctx.primitive.p, [0, 0, 0], ctx.primitive, ctx.metric, out)
    },
  })

  amr.initializeWithVectorPotential(
    (x, y, z) => {
      const r2 = (x - 3.8) ** 2 + y * y + z * z
      const blast = Math.exp(-3 * r2)
      return {
        rho: 0.8 + 1.5 * blast,
        p: 0.2 + 0.9 * blast,
        v1: -0.1,
        v2: 0.08 * y,
        v3: -0.06 * z,
      }
    },
    (x, y, z) => [
      -0.1 * y * Math.exp(-0.5 * ((x - 3.8) ** 2 + y * y + z * z)),
      0.1 * (x - 3.8) * Math.exp(-0.5 * ((x - 3.8) ** 2 + y * y + z * z)),
      0.03 * Math.sin(x),
    ],
  )

  for (let i = 0; i < 3; i++) amr.step()
  const d = amr.diagnostics()
  expect(d.minDensity).toBeGreaterThan(0)
  expect(d.minPressure).toBeGreaterThan(0)
  expect(d.radiationTotals.energy).toBeLessThan(0) // cooling removes energy
  expect(d.maxDivergenceB).toBeLessThan(1e-12)
  for (let m = 0; m < 8; m++) {
    expect(Math.abs(d.budgetResidual[m]!)).toBeLessThan(1e-11)
  }
})

test('Block 10d: dynamic adapt() regridding and CFL violation rollback preserve conservation and divB = 0', () => {
  const periodic = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const amr = new MagneticAmr3D({
    metric: minkowski3DMetric(),
    eos: eos53,
    domain: unitDomain,
    baseCells: [8, 8, 8],
    boundary: {x1: periodic, x2: periodic, x3: periodic},
    integrator: 'rk2',
    cfl: 0.35,
    maxLevel: 1,
    subcycleRatio: 2,
  })

  amr.initializeWithVectorPotential(
    (x, y, z) => {
      const r2 = (x - 0.5) ** 2 + (y - 0.5) ** 2 + (z - 0.5) ** 2
      const pulse = Math.exp(-40 * r2)
      return {
        rho: 1.0 + 2.5 * pulse,
        p: 0.3 + 1.5 * pulse,
        v1: 0.25,
        v2: 0.05,
        v3: 0.0,
      }
    },
    (x, y) => [0, 0, 0.06 * Math.sin(2 * Math.PI * x) * Math.cos(2 * Math.PI * y)],
  )

  const regrid1 = amr.adapt({refineAbove: 0.2, coarsenBelow: 0.04, bufferCells: 1})
  expect(regrid1.levels).toBe(2)
  expect(regrid1.maxDivergenceB).toBeLessThan(1e-13)

  amr.step()
  amr.step()

  // Shrink full coverage, then shift the interior box across surviving and newly refined cells.
  expect(amr.diagnostics().maxDivergenceB).toBeLessThan(1e-13)
  const regrid2 = amr.adaptWithBoxes([[createAmrBox3D(4, 14, 2, 12, 2, 12)]])
  expect(regrid2.maxDivergenceB).toBeLessThan(1e-13)
  const regrid3 = amr.adaptWithBoxes([[createAmrBox3D(2, 12, 2, 12, 2, 12)]])
  expect(regrid3.maxDivergenceB).toBeLessThan(1e-13)

  amr.step()
  const d = amr.diagnostics()
  expect(d.maxDivergenceB).toBeLessThan(1e-12)
  for (let m = 0; m < 8; m++) {
    expect(Math.abs(d.budgetResidual[m]!)).toBeLessThan(1e-11)
  }

  // CFL violation rollback check
  const timeBefore = amr.time
  const stepsBefore = amr.steps
  expect(() => amr.step(100)).toThrow(KerrFluidError)
  expect(amr.time).toBe(timeBefore)
  expect(amr.steps).toBe(stepsBefore)
  expect(amr.diagnostics().totals.mass).toBeCloseTo(d.totals.mass, 14)

  const patchBefore = amr.patchesAtLevel(1)[0]
  expect(() => amr.adaptWithBoxes([
    [createAmrBox3D(2, 12, 2, 12, 2, 12)],
    [createAmrBox3D(8, 12, 8, 12, 8, 12)],
  ])).toThrow(KerrFluidError)
  expect(amr.patchesAtLevel(1)[0]).toBe(patchBefore)
  expect(amr.diagnostics()).toEqual(d)
})
