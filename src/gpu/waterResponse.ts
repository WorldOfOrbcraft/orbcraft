// Physical water-surface plane for the force-field material (docs/disc-field.md).
// Reads PlanetForces only. Writes foam coverage, fluid presence and the free-surface slope per texel.
import {smooth as smoothstep} from './interpolation'
import {WET_M} from '../simulation/planetForces/wet'
import type {PlanetForces} from '../simulation/planetForces'

/**
 * Display constants for the water response. Slopes are rise over run of the resolved free surface.
 * Breaking responds to compression relative to the local wave speed (docs/disc-field.md).
 * Albedos are display-encoded RGB: sea foam ~0.55 linear (Whitlock et al. 1982),
 * sediment-laden flood water ~0.05-0.08 linear (turbid coastal water reflectance) and exposed wet mud ~0.03.
 */
export const FORCE_SURFACE = {
  /** Log display of slope magnitude: `floor` maps to the first visible tilt, `ceiling` to `tilt`. */
  slopeFloor: 1e-6, slopeCeiling: .1, tilt: .45,
  breakRatio: [.5, .9], breakSlope: [.2, .45],
  /** Still depth used when the column is thinner than this, metres. */
  minDepthM: 1,
  /** Flood depth over which ground stops showing through turbid water, metres. */
  turbidDepthM: .5,
  foam: [.77, .77, .76], turbid: [.31, .29, .23], mud: [.25, .21, .16],
  /** Cox-Munk wind contribution to the mean square slope per m/s. */
  coxMunk: .00512,
} as const

/** Stored slope units per unit rise over run. */
export const SLOPE_SCALE = 1000

/** Height/slope approximation for legacy input with no face velocity diagnostics. */
export function foamCoverage(crestM: number, stillDepthM: number, slope: number) {
  const [r0, r1] = FORCE_SURFACE.breakRatio, [s0, s1] = FORCE_SURFACE.breakSlope
  const ratio = Math.max(crestM, 0) / Math.max(stillDepthM, FORCE_SURFACE.minDepthM)
  const depthLimited = stillDepthM > 0 ? smoothstep(r0, r1, ratio) : 0, steep = smoothstep(s0, s1, slope)
  return 1 - (1 - depthLimited) * (1 - steep)
}

// A simple wave advancing into still water has Δu/√(gh) = 2(1-√(d/h)) with h=d+crest.
// The measured jump spans one solver cell. Map back inside the transition to retain the crest scale.
const simpleWaveJump = (ratio: number) => 2 * (1 - 1 / Math.sqrt(1 + ratio))
const jumpLow = simpleWaveJump(FORCE_SURFACE.breakRatio[0]), jumpHigh = simpleWaveJump(FORCE_SURFACE.breakRatio[1])

function compressiveFoam(jump: number, gh: number) {
  if (!(jump > 0 && gh > 0 && jump * jump > jumpLow * jumpLow * gh) || !Number.isFinite(jump)) return 0
  const j = jump / Math.sqrt(gh)
  if (j >= jumpHigh) return 1
  const depthRatio = 1 - .5 * j
  return smoothstep(FORCE_SURFACE.breakRatio[0], FORCE_SURFACE.breakRatio[1], 1 / (depthRatio * depthRatio) - 1)
}

/** Display tilt for a physical slope magnitude: monotonic, continuous, bounded by `tilt`. Mirrors ocWaterTilt. */
export function waterTilt(slope: number) {
  const {slopeFloor, slopeCeiling, tilt} = FORCE_SURFACE
  if (!(slope > 0)) return 0
  return tilt * Math.min(1, Math.log1p(slope / slopeFloor) / Math.log1p(slopeCeiling / slopeFloor))
}

/** True when the material has a water surface that the plane describes. */
export const hasWaterPlane = (forces: Partial<Pick<PlanetForces, 'material'>>) => forces.material === 'ocean'

/**
 * Fills RGBA texels: foam coverage, fluid presence (0 or 1), east and north slope of the free surface in
 * thousandths (half floats keep tsunami slopes near 1e-6 above their subnormal range).
 * Pass 'wave' to store displacement (m) and foam in RG, or 'level' for the absolute free-surface
 * elevation and foam. The latter is zero on dry cells. Without a bed the datum is the rest level.
 * This lets hosts with an existing elevation sampler avoid a second packing pass.
 * Differences use only wet neighbours, so a shoreline is not read as a water slope. Returns peak foam.
 */
export function packWaterPlane(target: Float32Array, columns: Int32Array, rows: Int32Array,
  forces: Pick<PlanetForces, 'width' | 'height' | 'radiusM' | 'wave' | 'water'> &
    Pick<PlanetForces, 'groundElevationM' | 'waterDatumM' | 'waterJumpMps'> & Partial<Pick<PlanetForces, 'gravityMps2'>>,
  layout: 'coverage' | 'wave' | 'level' = 'coverage') {
  const heights = layout !== 'coverage', levels = layout === 'level'
  // wave is relative to max(ground, local datum). Above the initial coastline, two equal
  // water levels can have different depths. Only the level gradient tilts the sea.
  const bed = forces.groundElevationM, datum = forces.waterDatumM
  const reference = (i: number) => {
    const d = datum ? datum[i] : 0
    return bed && bed[i] > d ? bed[i] : d
  }
  const {width: W, height: H, radiusM, wave, water, waterJumpMps, gravityMps2 = 9.81} = forces
  if (waterJumpMps && waterJumpMps.length !== W * H) throw RangeError('Invalid water jump grid')
  const w = columns.length, h = rows.length
  if (target.length !== w * h * 4) throw RangeError('Invalid water plane target')
  const dLon = 2 * Math.PI / W, dLat = Math.PI / H
  const [r0] = FORCE_SURFACE.breakRatio, [s0] = FORCE_SURFACE.breakSlope, minD = FORCE_SURFACE.minDepthM
  let peak = 0
  for (let y = 0, o = 0; y < h; y++) {
    const sy = rows[y], lat = Math.PI / 2 - (sy + .5) * dLat
    const run = radiusM * Math.max(Math.cos(lat), .5 * dLat) * dLon, runY = radiusM * dLat
    const row = sy * W, rn = Math.max(0, sy - 1) * W, rs = Math.min(H - 1, sy + 1) * W
    for (let x = 0; x < w; x++, o += 4) {
      const sx = columns[x], i = row + sx, c = wave[i]
      if (!(water[i] > WET_M) || !Number.isFinite(c)) {
        target[o] = layout === 'wave' && Number.isFinite(c) ? c : 0
        target[o + 1] = target[o + 2] = target[o + 3] = 0
        continue
      }
      const e = row + (sx + 1 === W ? 0 : sx + 1), west = row + (sx === 0 ? W - 1 : sx - 1), n = rn + sx, s = rs + sx
      const level = c + reference(i)
      let gx = 0, gy = 0, nx = 0, ny = 0, q: number
      if (water[e] > WET_M && Number.isFinite(q = wave[e])) {gx += (q + reference(e)) - level; nx++}
      if (water[west] > WET_M && Number.isFinite(q = wave[west])) {gx += level - (q + reference(west)); nx++}
      if (n !== i && water[n] > WET_M && Number.isFinite(q = wave[n])) {gy += (q + reference(n)) - level; ny++}
      if (s !== i && water[s] > WET_M && Number.isFinite(q = wave[s])) {gy += level - (q + reference(s)); ny++}
      const east = nx ? gx / (nx * run) : 0, north = ny ? gy / (ny * runY) : 0
      let foam: number
      if (waterJumpMps) {
        // Use the actual column even on new ground. A resting uplift and uniform drift have no jump.
        foam = compressiveFoam(waterJumpMps[i], gravityMps2 * water[i])
      } else {
        // Legacy grids have no still depth on newly flooded land.
        const depth = bed && bed[i] >= (datum ? datum[i] : 0) ? 0 : water[i] - c
        foam = east*east + north*north < s0*s0 && c < r0 * Math.max(depth,minD)
          ? 0 : foamCoverage(c, depth, Math.hypot(east,north))
      }
      target[o] = levels ? level : heights ? c : foam; target[o + 1] = heights ? foam : 1
      target[o + 2] = east * SLOPE_SCALE; target[o + 3] = north * SLOPE_SCALE
      if (foam > peak) peak = foam
    }
  }
  return peak
}
