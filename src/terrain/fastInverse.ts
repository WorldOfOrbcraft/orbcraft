import type {GeoProjection} from 'd3-geo'
import type {Camera, ProjectionId, Viewport} from '../core/types'
import type {LobeSide, RowState} from './projectedRows'
import type {CustomRowPlan, PixelInverseMethod} from './projectedPixels'
import {setUndoably} from '../core/registration'

// The approximate pixel inverse (0.40, its own module since 0.41): a raster frame takes it with `inverse: fastInverse`,
// or with `inverse: 'fast'` once `registerFastInverse(fastInverse)` has named it. A bundle that never names it carries
// none of it: the exact scan only keeps its row values in `RowState`. (A lazy `import()` was measured and dropped: the
// bundlers' module-preload helper it brings costs more than the code it would defer.)
//
// Every family but the maps cut into lobes: each pixel's raw x is taken as `invert` takes it; what follows is the same
// point by other arithmetic: the unrotated unit vector (X, Y, Z) = (cos φ cos λ, cos φ sin λ, sin φ), turned by
// rotateRadians with γ = 0 (X cos δφ + Z sin δφ, Y, Z cos δφ − X sin δφ), and its angles by tableAtan2, the latitude as
// atan2(Z, √(X² + Y²)), which is better conditioned near the poles than asin Z. Within 10⁻⁹° of the exact inverse
// (docs/guides/terrain.md#pixel-inverse). Maps cut into lobes (0.41): see `lobed` below.

const pi = Math.PI, halfPi = pi / 2, tau = pi * 2, degrees = 180 / pi
/** The satellite's distance in radii, Equal Earth's M and the latitude of a rejected pixel (`REJECTED`), as
 * terrain/projectedRows has them. */
const SATELLITE_P = 2, M = Math.sqrt(3) / 2, REJECTED = Infinity

// |y| / |x| or its reciprocal t ∈ [0, 1] is split at the nearest c = i / 64; atan t = atan c + atan d,
// d = (t − c) / (1 + t c), |d| ≤ 1/128, and atan d = d − d³/3 + d⁵/5 leaves out less than |d|⁷/7 < 2.5·10⁻¹⁶. With the
// table's and the arithmetic's rounding the result is within 2·10⁻¹⁵ rad of Math.atan2 (tests/unit/raster-inverse-0400.spec.ts
// samples 4·10⁶ arguments). atan2(0, 0) is 0, as d3's turn never reaches it inside a fast span.
const ATAN_STEPS = 64
/** How many pixels the approximate inverse steps cos λ and sin λ along a row before taking them afresh. */
const RESEED = 32
const atanTable = /* @__PURE__ */ Float64Array.from({length: ATAN_STEPS + 1}, (_, i) => Math.atan(i / ATAN_STEPS))
/** atan2(y, x) by a 65-entry table and a fifth-order series: within 2·10⁻¹⁵ rad of Math.atan2. */
export function tableAtan2(y: number, x: number): number {
  const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y
  if (ax === 0 && ay === 0) return 1 / x < 0 ? (1 / y < 0 ? -pi : pi) : y
  const steep = ay > ax, t = steep ? ax / ay : ay / ax
  const i = (t * ATAN_STEPS + .5) | 0, c = i / ATAN_STEPS
  const d = (t - c) / (1 + t * c), d2 = d * d
  let a = atanTable[i] + (d - d * d2 * (1 / 3 - d2 * .2))
  if (steep) a = halfPi - a
  if (x < 0) a = pi - a
  return y < 0 || y === 0 && 1 / y < 0 ? -a : a
}

/** The turned unit vector's longitude and latitude into out[j], out[j + 1] (degrees), λ wrapped as `invert` wraps it:
 * plus `ndl` where `turn` is 1, alone where it is 2 (`RowState.dl`, `wrapAlone`). The loops pass the row's values as
 * arguments, which the JIT keeps in registers (reading them from the state per pixel measured 20% slower). */
function write(out: Float64Array, j: number, X: number, Y: number, Z: number, turn: number, ndl: number) {
  let l = tableAtan2(Y, X)
  const p = tableAtan2(Z, Math.sqrt(X * X + Y * Y))
  if (turn === 1) {
    l += ndl
    if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
  } else if (turn === 2 && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
  out[j] = l * degrees; out[j + 1] = p * degrees
}
const turnOf = (s: RowState) => s.ndl ? 1 : s.wrapAlone ? 2 : 0

/** Pseudocylinders turned about a horizontal axis (the unturned ones take `ProjectedRow.exactRun`, which is exact):
 * φ is the row's, λ linear in x, and cos λ and sin λ step along the row by the turn through one pixel's δλ, taken
 * afresh from λ every RESEED pixels. */
function pseudocylinder(s: RowState, first: number, count: number, width: number, columns: number, out: Float64Array) {
  const {lambda, a, b, dx, k, cosDP, sinDP, ndl} = s, cp = s.cosPhi, sp = s.sinPhi, turn = turnOf(s)
  const zs = sp * sinDP, zc = sp * cosDP, cc = cp * cosDP, cs = cp * sinDP
  const slope = lambda === 0 ? 1 / a : lambda === 1 ? M * a / b : 1, step = slope * (width / columns) / k
  const cd = Math.cos(step), sd = Math.sin(step)
  let c = 0, sn = 0
  for (let i = 0, j = 0; i < count; i++, j += 2) {
    if ((i & (RESEED - 1)) === 0) {
      const xr = ((first + i + .5) * width / columns - dx) / k
      const l = lambda === 0 ? xr / a : lambda === 1 ? M * xr * a / b : xr
      c = Math.cos(l); sn = Math.sin(l)
    } else {
      const t = c * cd - sn * sd
      sn = sn * cd + c * sd; c = t
    }
    const X = c * cc + zs, Y = sn * cp, Z = zc - c * cs
    let l = tableAtan2(Y, X)
    if (turn === 1) {
      l += ndl
      if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    } else if (turn === 2 && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    out[j] = l * degrees; out[j + 1] = tableAtan2(Z, Math.sqrt(X * X + Y * Y)) * degrees
  }
}

// The azimuthal maps: a pixel at raw distance r from the centre lies at angle c from it along its own bearing,
// (X, Y, Z) = (cos c, x sin c / r, y sin c / r), with sin c / r and cos c of each map's angle(r) by algebra. The globe
// (sin c / r = 1, cos c = √(1 − r²)) has its own loop.
function globe(s: RowState, first: number, count: number, width: number, columns: number, out: Float64Array) {
  const {yr, dx, k, cosDP, sinDP, phiGamma, ndl} = s, y2 = s.a, zs = yr * sinDP, zc = yr * cosDP, turn = turnOf(s)
  for (let i = 0, j = 0; i < count; i++, j += 2) {
    const xr = ((first + i + .5) * width / columns - dx) / k, r2 = xr * xr + y2
    const X = r2 < 1 ? Math.sqrt(1 - r2) : 0
    if (phiGamma) write(out, j, X * cosDP + zs, xr, zc - X * sinDP, turn, ndl)
    else write(out, j, X, xr, yr, turn, ndl)
  }
}
function azimuthal(s: RowState, first: number, count: number, width: number, columns: number, out: Float64Array) {
  const {yr, dx, k, cosDP, sinDP, phiGamma, lambda, angle, ndl} = s, y2 = s.a, turn = turnOf(s)
  for (let i = 0, j = 0; i < count; i++, j += 2) {
    const xr = ((first + i + .5) * width / columns - dx) / k, r2 = xr * xr + y2
    let q: number, cc: number
    if (lambda === 5) {
      // The satellite: sin c as satelliteVerticalRaw(P).invert finds it.
      const rho = r2 > 0 ? Math.sqrt(r2) : 0, t = 1 - r2 * (SATELLITE_P + 1) / (SATELLITE_P - 1)
      const sinc = (SATELLITE_P - (t > 0 ? Math.sqrt(t) : 0)) / ((SATELLITE_P - 1) / rho + rho / (SATELLITE_P - 1)), c2 = 1 - sinc * sinc
      q = rho ? sinc / rho : 1; cc = c2 > 0 ? Math.sqrt(c2) : 0
    } else if (angle === 1) {
      const r = Math.sqrt(r2)
      q = r ? Math.sin(r) / r : 1; cc = Math.cos(r)
    } else if (angle === 2) {
      q = r2 < 4 ? Math.sqrt(1 - r2 / 4) : 0; cc = 1 - r2 / 2
    } else if (angle === 3) {
      q = 2 / (1 + r2); cc = (1 - r2) / (1 + r2)
    } else {
      q = 1 / Math.sqrt(1 + r2); cc = q
    }
    const X = cc, Y = xr * q, Z = yr * q
    if (phiGamma) write(out, j, X * cosDP + Z * sinDP, Y, Z * cosDP - X * sinDP, turn, ndl)
    else write(out, j, X, Y, Z, turn, ndl)
  }
}

/** How far below d3's 10⁻⁶ (raw units) the forward check of a lobe's end pixels must stay for the whole lobe to pass. */
const LOBE_MARGIN = .5e-6
/** The lobe of d3's bound boxes that holds raw x X on this row, as the exact inverter searches them (first match). */
function lobeAtX(side: LobeSide, rowIn: Uint8Array, X: number) {
  const {x0, x1} = side
  for (let n = 0; n < x0.length; n++) if (x0[n] <= X && X < x1[n] && rowIn[n]) return n
  return -1
}
/** The forward lobe of longitude `at`, as the exact inverter searches it. */
function forwardOf(side: LobeSide, at: number) {
  const {east} = side
  let j = 0
  for (const n = east.length - 1; j < n && at > east[j]; ++j);
  return j
}

/**
 * Maps cut into lobes (0.41: the interrupted Mollweide, Goode homolosine, Boggs and sinusoidal maps, and a page's
 * layout whose raw projection has `rows`). The exact inverter searches d3's bound boxes for each pixel's lobe, takes
 * λ = λ_row(x − off) + c and the row's φ, searches the forward lobe of λ and checks that the forward map gives back x
 * within 10⁻⁶ (raw units). On a row of a pseudocylindrical map λ is affine in x and the forward error |x′ − x| is the
 * absolute value of an affine function of x, so both searches and the check are settled at a lobe's two end pixels:
 * where both pixels find the same box (and no earlier box reaches between them), the same forward lobe, and a forward
 * error below 0.5·10⁻⁶, every pixel between them does too, and its point is λ_row's own double, bit for bit. A lobe that
 * fails any of these, and a row whose raw projection has no `rows`, keeps the exact inverter pixel by pixel. Pixels
 * between the lobes are written as the plan's inverter writes them: rejected in a gap, otherwise a pole for
 * `invertPoint`.
 */
function lobed(s: RowState, first: number, count: number, width: number, columns: number, out: Float64Array) {
  const {lobes, kit, sides, yr} = s
  // The row's hemisphere for the inverse (by y) and for the forward map (by φ), whether the forward map gives back the
  // row's y, and which boxes hold the row, as the exact inverter has them for this row.
  if (!lobes || !lobes.invert || !kit || !sides || s.phiGamma || !(Math.abs(kit.y - yr) < 1e-6)) return false
  const side = sides[+(yr < 0)], forward = sides[+(kit.phi < 0)], rowIn = Uint8Array.from(side.y0, (y0, n) => +(y0 <= yr && yr < side.y1[n]))
  const {lo, hi, gapLo, gapHi, invert} = lobes, {dx, k, ndl, wrapAlone, add} = s, {c, off} = side
  for (let n = 1; n < lobes.count; n++) if (!(lo[n] >= hi[n - 1])) return false
  for (let n = 1; n < lobes.gaps; n++) if (!(gapLo[n] > gapHi[n - 1])) return false
  const p = kit.phi * degrees, point: [number, number] = [0, 0]
  const at = (X: number, i: number) => kit.lambda(X - off[i]) + c[i]
  const error = (X: number, l: number, j: number) => Math.abs(kit.x(l - forward.c[j]) + add[j] - X)
  let n = 0, g = 0
  for (let i = 0, j = 0; i < count;) {
    const col = first + i, x = (col + .5) * width / columns
    while (n < lobes.count && !(x < hi[n])) n++
    if (n < lobes.count && x > lo[n]) {
      // The pixels of this lobe from here on.
      let m = i
      while (m + 1 < count && (first + m + 1 + .5) * width / columns < hi[n]) m++
      const XA = (x - dx) / k, XB = ((first + m + .5) * width / columns - dx) / k
      const box = lobeAtX(side, rowIn, XA)
      let fast = box >= 0 && lobeAtX(side, rowIn, XB) === box
      // An earlier box that reaches between the ends would take some of the pixels between them.
      for (let b = 0; fast && b < box; b++) if (rowIn[b] && side.x0[b] <= XB && XA < side.x1[b]) fast = false
      if (fast) {
        const lA = at(XA, box), lB = at(XB, box), jA = forwardOf(forward, lA)
        fast = forwardOf(forward, lB) === jA && error(XA, lA, jA) < LOBE_MARGIN && error(XB, lB, jA) < LOBE_MARGIN
      }
      for (; i <= m; i++, j += 2) {
        if (!fast) {
          invert((first + i + .5) * width / columns, point)
          out[j] = point[0]; out[j + 1] = point[1]
          continue
        }
        let l = at(((first + i + .5) * width / columns - dx) / k, box)
        if (ndl) {
          l += ndl
          if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
        } else if (wrapAlone && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
        out[j] = l * degrees; out[j + 1] = p
      }
      continue
    }
    // Between the lobes, as interruptedPlan's inverter: a pole for invertPoint, or rejected in a gap.
    while (g < lobes.gaps && x > gapHi[g]) g++
    out[j] = 0; out[j + 1] = g < lobes.gaps && x >= gapLo[g] ? REJECTED : 90
    i++; j += 2
  }
  return true
}

/** A host's row inverse for a projection without a built-in row plan (`registerRowInverse`). */
export type RowInverseFactory = (projection: GeoProjection, kind: ProjectionId, camera: Camera | undefined, viewport: Viewport) => CustomRowPlan | undefined
const custom = new Map<string, RowInverseFactory>()

/**
 * The approximate pixel inverse (0.40; a module of its own and an object since 0.41). Pass it as a frame's `inverse`
 * (`renderTerrain`, `paintSurfaceLayers`, `visitProjectedPixels`), or call `registerFastInverse(fastInverse)` once so
 * that `inverse: 'fast'` takes it. Within 10⁻⁹° of the exact inverse and 10⁻⁸ px once projected
 * back, on the same pixels (docs/guides/terrain.md#pixel-inverse); maps cut into lobes give the exact doubles.
 * Projections without a built-in row plan take the row inverses hosts register with `registerRowInverse`.
 */
export const fastInverse: PixelInverseMethod = {
  name: 'fast',
  row(state, first, count, width, columns, out) {
    const lambda = state.lambda
    if (lambda <= 2) {
      if (!state.phiGamma) return false
      pseudocylinder(state, first, count, width, columns, out)
    } else if (lambda === 3 && state.angle === 0) globe(state, first, count, width, columns, out)
    else if (lambda === 3 || lambda === 5) azimuthal(state, first, count, width, columns, out)
    else return lobed(state, first, count, width, columns, out)
    return true
  },
  plan(projection, kind, camera, viewport) {
    return custom.get(kind)?.(projection, kind, camera, viewport)
  },
}

/**
 * Registers a host's fast row inverse for projection `kind` (0.41): for a map without a built-in row plan (its own
 * `registerProjection` definition, or a d3 projection painted under its own id), `factory` is called once per scan with
 * the projection, the camera it was made with (where `createProjection` made it and it is unchanged, otherwise
 * undefined) and the viewport, and returns a plan of rows, or undefined to keep the exact inverse. Each row gives a span
 * of viewport x whose pixel centres strictly inside it take the row's `run`; the scan checks only that each written
 * point is finite and short of the poles (|φ| < 89.99°, otherwise the pixel takes `invertPoint`), so the span must
 * hold only visible pixels whose inverse the run gives within the host's own bound. Pixels outside the span take
 * `invertPoint`. Frames take it with `inverse: fastInverse` (or 'fast'), never in the exact mode. Returns a function
 * that removes the registration (0.48: and puts back the factory it replaced). See docs/guides/terrain.md#custom-row-inverse.
 */
export function registerRowInverse(kind: ProjectionId, factory: RowInverseFactory): () => void {
  return setUndoably(custom, kind, factory)
}
