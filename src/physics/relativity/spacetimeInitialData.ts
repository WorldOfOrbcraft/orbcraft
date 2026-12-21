// 3D Cartesian grid construction and vacuum initial data generators (Minkowski, perturbed flat space,
// Apples-with-Apples gauge wave, and N-hole / two-hole Brill-Lindquist puncture data).
//
// References:
//  - D. R. Brill & R. W. Lindquist, Phys. Rev. 131, 471 (1963): time-symmetric N-black-hole conformally flat data.
//  - M. Alcubierre et al., Class. Quantum Grav. 21, 589 (2004), arXiv:gr-qc/0305023: gauge-wave testbed.
//  - M. Campanelli et al., Phys. Rev. Lett. 96, 111101 (2006), arXiv:gr-qc/0511048: pre-collapsed moving-puncture lapse.

import {initBowenYork} from './bowenYork'
import {
  FIELD_ALPHA,
  FIELD_AXX,
  FIELD_GAMMAX,
  FIELD_GXX,
  FIELD_GYY,
  FIELD_GZZ,
  FIELD_K,
  FIELD_W,
  SPACETIME_NUM_FIELDS,
  SpacetimeError,
  type SpacetimeGrid,
  type SpacetimeGridSpec,
  type SpacetimeInitialDataSpec,
  type SpacetimeInitialDataSummary,
  type SpacetimePunctureSummary,
} from './spacetimeTypes'

export function createSpacetimeGrid(spec: SpacetimeGridSpec): SpacetimeGrid {
  const nx = spec.nx
  const ny = spec.ny ?? nx
  const nz = spec.nz ?? nx
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || !Number.isInteger(nz) || nx < 8 || ny < 8 || nz < 8) {
    throw new SpacetimeError('invalid-input', 'Grid dimensions nx, ny, nz must be integers >= 8', {nx, ny, nz})
  }
  const totalPoints = nx * ny * nz
  if (totalPoints > 1 << 23) {
    throw new SpacetimeError('invalid-input', `Grid totalPoints=${totalPoints} exceeds CPU safety cap (8388608)`, {totalPoints})
  }
  const b = spec.bounds
  const L = spec.halfExtent ?? 4
  const xMin = b ? b.xMin : -L
  const xMax = b ? b.xMax : L
  const yMin = b ? b.yMin : -L
  const yMax = b ? b.yMax : L
  const zMin = b ? b.zMin : -L
  const zMax = b ? b.zMax : L
  if (
    !(Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin) ||
    !(Number.isFinite(yMin) && Number.isFinite(yMax) && yMax > yMin) ||
    !(Number.isFinite(zMin) && Number.isFinite(zMax) && zMax > zMin)
  ) {
    throw new SpacetimeError('invalid-input', 'Grid bounds must be finite with max > min')
  }
  const dx = (xMax - xMin) / nx
  const dy = (yMax - yMin) / ny
  const dz = (zMax - zMin) / nz
  return {
    nx, ny, nz, totalPoints,
    xMin, xMax, yMin, yMax, zMin, zMax,
    dx, dy, dz, dxMin: Math.min(dx, dy, dz),
    center: [0.5 * (xMin + xMax), 0.5 * (yMin + yMax), 0.5 * (zMin + zMax)],
  }
}

export function allocateSpacetimeFields(totalPoints: number): Float64Array[] {
  return Array.from({length: SPACETIME_NUM_FIELDS}, () => new Float64Array(totalPoints))
}

export function gridCoordX(g: SpacetimeGrid, i: number): number { return g.xMin + (i + 0.5) * g.dx }
export function gridCoordY(g: SpacetimeGrid, j: number): number { return g.yMin + (j + 0.5) * g.dy }
export function gridCoordZ(g: SpacetimeGrid, k: number): number { return g.zMin + (k + 0.5) * g.dz }
export function gridIndex(g: SpacetimeGrid, i: number, j: number, k: number): number { return (k * g.ny + j) * g.nx + i }

function clearToMinkowski(g: SpacetimeGrid, fields: Float64Array[]): void {
  for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) fields[f]!.fill(0)
  fields[FIELD_W]!.fill(1)
  fields[FIELD_GXX]!.fill(1)
  fields[FIELD_GYY]!.fill(1)
  fields[FIELD_GZZ]!.fill(1)
  fields[FIELD_ALPHA]!.fill(1)
  void g
}

/** Populate exact Minkowski space. */
export function initMinkowski(grid: SpacetimeGrid, fields: Float64Array[]): SpacetimeInitialDataSummary {
  clearToMinkowski(grid, fields)
  return {kind: 'minkowski', admMass: 0, punctures: []}
}

/**
 * Populate a smooth weak-field metric & lapse perturbation on flat space.
 * The conformal metric diag(e^h, e^h, e^-2h) preserves det(tilde gamma) = 1 identically.
 */
export function initPerturbedFlatSpace(
  grid: SpacetimeGrid,
  fields: Float64Array[],
  spec: Extract<SpacetimeInitialDataSpec, {kind: 'perturbed-flat'}>,
): SpacetimeInitialDataSummary {
  clearToMinkowski(grid, fields)
  const amp = spec.amplitude ?? 1e-3
  const lapseAmp = spec.lapseAmplitude ?? 0
  const profile = spec.profile ?? 'gaussian'
  const sigma = spec.width ?? 1.2
  const [kx, ky, kz] = spec.waveNumbers ?? [1, 1, 1]
  if (!Number.isFinite(amp) || !Number.isFinite(lapseAmp) || !(sigma > 0)) {
    throw new SpacetimeError('invalid-input', 'Invalid perturbed-flat amplitude or width')
  }
  const Lx = grid.xMax - grid.xMin, Ly = grid.yMax - grid.yMin, Lz = grid.zMax - grid.zMin
  const [cx, cy, cz] = grid.center
  const {nx, ny, nz} = grid
  const gxx = fields[FIELD_GXX]!, gyy = fields[FIELD_GYY]!, gzz = fields[FIELD_GZZ]!, alpha = fields[FIELD_ALPHA]!
  const Gammax = fields[FIELD_GAMMAX]!, Gammay = fields[FIELD_GAMMAX + 1]!, Gammaz = fields[FIELD_GAMMAX + 2]!

  for (let k = 0; k < nz; k++) {
    const z = gridCoordZ(grid, k) - cz
    for (let j = 0; j < ny; j++) {
      const y = gridCoordY(grid, j) - cy
      for (let i = 0; i < nx; i++) {
        const x = gridCoordX(grid, i) - cx
        const p = (k * ny + j) * nx + i
        let s: number, dsx: number, dsy: number, dsz: number
        if (profile === 'periodic-mode') {
          const ax = 2 * Math.PI * kx / Lx, ay = 2 * Math.PI * ky / Ly, az = 2 * Math.PI * kz / Lz
          const sx = Math.sin(ax * (gridCoordX(grid, i) - grid.xMin))
          const sy = Math.sin(ay * (gridCoordY(grid, j) - grid.yMin))
          const sz = Math.sin(az * (gridCoordZ(grid, k) - grid.zMin))
          s = sx * sy * sz
          dsx = ax * Math.cos(ax * (gridCoordX(grid, i) - grid.xMin)) * sy * sz
          dsy = ay * sx * Math.cos(ay * (gridCoordY(grid, j) - grid.yMin)) * sz
          dsz = az * sx * sy * Math.cos(az * (gridCoordZ(grid, k) - grid.zMin))
        } else {
          const r2 = x * x + y * y + z * z
          const invS2 = 1 / (sigma * sigma)
          s = Math.exp(-r2 * invS2)
          dsx = -2 * x * invS2 * s
          dsy = -2 * y * invS2 * s
          dsz = -2 * z * invS2 * s
        }
        const h = amp * s
        const ex = Math.exp(h), ez = Math.exp(-2 * h)
        gxx[p] = ex
        gyy[p] = ex
        gzz[p] = ez
        // Exact analytical Gamma^i = -partial_j gtilde^{ij} = (e^-h * dh_x, e^-h * dh_y, -2 e^{2h} * dh_z)
        Gammax[p] = amp * dsx / ex
        Gammay[p] = amp * dsy / ex
        Gammaz[p] = -2 * amp * dsz / ez
        alpha[p] = 1 + lapseAmp * s
      }
    }
  }
  return {kind: 'perturbed-flat', admMass: 0, punctures: []}
}

/**
 * Exact Apples-with-Apples gauge wave at t = t0 (default 0):
 *   ds^2 = -H(u) dt^2 + H(u) du^2 + dv^2 + dw^2,  H(u) = 1 - A sin(2 pi (u - t) / L)
 * Satisfies vacuum Einstein equations with harmonic slicing (d_t alpha = -alpha^2 K) and zero shift identically.
 */
export function evaluateGaugeWaveAt(
  grid: SpacetimeGrid,
  outFields: Float64Array[],
  t: number,
  spec: Extract<SpacetimeInitialDataSpec, {kind: 'gauge-wave'}>,
): void {
  clearToMinkowski(grid, outFields)
  const amp = spec.amplitude ?? 0.05
  const axis = spec.axis ?? 'x'
  const len = axis === 'x' ? grid.xMax - grid.xMin : axis === 'y' ? grid.yMax - grid.yMin : grid.zMax - grid.zMin
  const wavelength = spec.wavelength ?? len
  if (!(Math.abs(amp) < 1) || !(wavelength > 0)) {
    throw new SpacetimeError('invalid-input', 'Gauge wave requires |amplitude| < 1 and wavelength > 0')
  }
  const kWave = 2 * Math.PI / wavelength
  const {nx, ny, nz} = grid
  const Wf = outFields[FIELD_W]!, Kf = outFields[FIELD_K]!, af = outFields[FIELD_ALPHA]!
  const gxx = outFields[FIELD_GXX]!, gyy = outFields[FIELD_GYY]!, gzz = outFields[FIELD_GZZ]!
  const Axx = outFields[FIELD_AXX]!, Ayy = outFields[FIELD_AXX + 3]!, Azz = outFields[FIELD_AXX + 5]!
  const Gx = outFields[FIELD_GAMMAX]!, Gy = outFields[FIELD_GAMMAX + 1]!, Gz = outFields[FIELD_GAMMAX + 2]!

  for (let k = 0; k < nz; k++) {
    const z = gridCoordZ(grid, k) - grid.zMin
    for (let j = 0; j < ny; j++) {
      const y = gridCoordY(grid, j) - grid.yMin
      for (let i = 0; i < nx; i++) {
        const x = gridCoordX(grid, i) - grid.xMin
        const u = axis === 'x' ? x : axis === 'y' ? y : z
        const phase = kWave * (u - t)
        const H = 1 - amp * Math.sin(phase)
        const dHu = -amp * kWave * Math.cos(phase)
        const dHt = -dHu // since u - t
        const sqH = Math.sqrt(H)
        const W = Math.pow(H, -1 / 6)
        const gPara = Math.pow(H, 2 / 3)
        const gPerp = Math.pow(H, -1 / 3)
        // K_uu = -d_t H / (2 sqrt(H)), K_perp = 0 => K = H^-1 K_uu = -d_t H / (2 H^(3/2))
        const Kuu = -dHt / (2 * sqH)
        const K = Kuu / H
        const AuuTilde = W * W * (Kuu - (1 / 3) * H * K) // = (2/3) W^2 K_uu
        const AperpTilde = W * W * (-(1 / 3) * K)
        // Gamma^u = -d_u (g^{uu}) = -d_u (H^{-2/3}) = (2/3) H^{-5/3} d_u H
        const Gu = (2 / 3) * Math.pow(H, -5 / 3) * dHu

        const p = (k * ny + j) * nx + i
        Wf[p] = W
        af[p] = sqH
        Kf[p] = K
        if (axis === 'x') {
          gxx[p] = gPara; gyy[p] = gPerp; gzz[p] = gPerp
          Axx[p] = AuuTilde; Ayy[p] = AperpTilde; Azz[p] = AperpTilde
          Gx[p] = Gu
        } else if (axis === 'y') {
          gxx[p] = gPerp; gyy[p] = gPara; gzz[p] = gPerp
          Axx[p] = AperpTilde; Ayy[p] = AuuTilde; Azz[p] = AperpTilde
          Gy[p] = Gu
        } else {
          gxx[p] = gPerp; gyy[p] = gPerp; gzz[p] = gPara
          Axx[p] = AperpTilde; Ayy[p] = AperpTilde; Azz[p] = AuuTilde
          Gz[p] = Gu
        }
      }
    }
  }
}

/**
 * Populate N-hole (typically 1-hole Schwarzschild or 2-hole Brill-Lindquist) time-symmetric initial data.
 *   psi = 1 + sum_a m_a / (2 |x - x_a|),  W = psi^-2,  tilde gamma_ij = delta_ij,  K_ij = 0.
 */
export function initBrillLindquist(
  grid: SpacetimeGrid,
  fields: Float64Array[],
  spec: Extract<SpacetimeInitialDataSpec, {kind: 'brill-lindquist'}>,
): SpacetimeInitialDataSummary {
  if (!spec.punctures.length) {
    throw new SpacetimeError('invalid-input', 'Brill-Lindquist initial data requires at least one puncture')
  }
  for (let a = 0; a < spec.punctures.length; a++) {
    const pa = spec.punctures[a]!
    if (!(pa.mass > 0) || !Number.isFinite(pa.mass)) {
      throw new SpacetimeError('invalid-input', `Puncture ${a} mass must be positive and finite`)
    }
    if (pa.position.some(c => !Number.isFinite(c))) {
      throw new SpacetimeError('invalid-input', `Puncture ${a} position must be finite`)
    }
    for (let b = a + 1; b < spec.punctures.length; b++) {
      const pb = spec.punctures[b]!
      const d = Math.hypot(pa.position[0] - pb.position[0], pa.position[1] - pb.position[1], pa.position[2] - pb.position[2])
      if (!(d > 0)) {
        throw new SpacetimeError('invalid-input', `Punctures ${a} and ${b} must have distinct positions`)
      }
    }
  }

  clearToMinkowski(grid, fields)
  const preCollapsed = (spec.lapse ?? 'pre-collapsed') === 'pre-collapsed'
  const {nx, ny, nz} = grid
  const Wf = fields[FIELD_W]!, af = fields[FIELD_ALPHA]!
  const ps = spec.punctures

  for (let k = 0; k < nz; k++) {
    const z = gridCoordZ(grid, k)
    for (let j = 0; j < ny; j++) {
      const y = gridCoordY(grid, j)
      for (let i = 0; i < nx; i++) {
        const x = gridCoordX(grid, i)
        let psi = 1
        let onPuncture = false
        for (let a = 0; a < ps.length; a++) {
          const pa = ps[a]!
          const r = Math.hypot(x - pa.position[0], y - pa.position[1], z - pa.position[2])
          if (r === 0) {
            onPuncture = true
            break
          }
          psi += 0.5 * pa.mass / r
        }
        const W = onPuncture ? 0 : 1 / (psi * psi)
        const p = (k * ny + j) * nx + i
        Wf[p] = W
        af[p] = preCollapsed ? W : 1
      }
    }
  }

  let admMass = 0
  const summaries: SpacetimePunctureSummary[] = ps.map((pa, a) => {
    admMass += pa.mass
    let factor = 1
    for (let b = 0; b < ps.length; b++) {
      if (a === b) continue
      const pb = ps[b]!
      const r = Math.hypot(pa.position[0] - pb.position[0], pa.position[1] - pb.position[1], pa.position[2] - pb.position[2])
      factor += 0.5 * pb.mass / r
    }
    return {
      mass: pa.mass,
      interactionMass: pa.mass * factor,
      initialPosition: [pa.position[0], pa.position[1], pa.position[2]],
    }
  })

  let separation: number | undefined
  if (ps.length === 2) {
    const p0 = ps[0]!.position, p1 = ps[1]!.position
    separation = Math.hypot(p0[0] - p1[0], p0[1] - p1[1], p0[2] - p1[2])
  }

  return {kind: 'brill-lindquist', admMass, punctures: summaries, separation}
}

export function initializeSpacetimeFields(
  grid: SpacetimeGrid,
  fields: Float64Array[],
  spec: SpacetimeInitialDataSpec,
): SpacetimeInitialDataSummary {
  if (spec.kind === 'minkowski') return initMinkowski(grid, fields)
  if (spec.kind === 'mapped') {
    const data = spec.sample(grid)
    if (!(Number.isFinite(spec.admMass) && spec.admMass >= 0) || data.length !== SPACETIME_NUM_FIELDS)
      throw new SpacetimeError('invalid-input','Invalid mapped initial data')
    for (const field of data) {
      if (field.length !== grid.totalPoints || !field.every(Number.isFinite))
        throw new SpacetimeError('invalid-input','Invalid mapped field size or values')
    }
    if (!data[FIELD_W]!.every(w=>w>0) || !data[FIELD_ALPHA]!.every(a=>a>0))
      throw new SpacetimeError('invalid-input','Mapped initial lapse and W must be positive')
    for (let i=0;i<data.length;i++) fields[i]!.set(data[i]!)
    return {kind:'mapped',admMass:spec.admMass,punctures:[]}
  }
  if (spec.kind === 'flat-flrw') {
    const density = spec.dust + spec.radiation
    if (!(spec.dust >= 0 && spec.radiation >= 0 && Number.isFinite(24*Math.PI*density)))
      throw new SpacetimeError('invalid-input','Expected finite nonnegative FLRW energy densities')
    initMinkowski(grid,fields)
    // Expanding branch at a=1. The periodic slice has no ADM boundary.
    fields[FIELD_K]!.fill(-Math.sqrt(24*Math.PI*density))
    return {kind:'flat-flrw',admMass:0,punctures:[]}
  }
  if (spec.kind === 'perturbed-flat') return initPerturbedFlatSpace(grid, fields, spec)
  if (spec.kind === 'gauge-wave') {
    evaluateGaugeWaveAt(grid, fields, 0, spec)
    return {kind: 'gauge-wave', admMass: 0, punctures: []}
  }
  if (spec.kind === 'bowen-york') {
    const {summary,diagnostic}=initBowenYork(grid,fields,spec)
    return {...summary,bowenYork:diagnostic}
  }
  return initBrillLindquist(grid, fields, spec)
}
