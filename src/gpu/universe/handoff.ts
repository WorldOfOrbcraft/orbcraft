// Planet handoff between the GPU disc path and the LOD patches (0.51, docs/guides/universe.md#圆盘与细节层次交接).
//
// The disc renderer (`createPlanetDiscs`) ray-casts a sphere in each pixel from a `SphereLens` whose numbers are in
// units of the planet's radius and stored as float32: from orbit that is exact to well below a pixel, but 1 m above
// Earth the eye sits at 1 + 1.6×10⁻⁷ radii, where the float spacing (1.2×10⁻⁷) is as large as the altitude, and the
// disc has no relief geometry. `planetLodBlend` therefore gives the disc the planet above an altitude and the LOD
// patches below another, with a cross-fade between (smoothstep in log altitude), and `planetDiscForCamera` builds
// the disc's lens, position and light from the same float64 camera so the two pictures line up at the handoff.
import type {SphereLens} from '../../simulation/impactCamera'
import {quatRotate, type UniverseCamera} from '../../universe/camera'
import type {Vec3d} from '../../universe/precision'

export interface LodBlendOptions {
  /** Altitude / radius below which only patches draw (default 0.05: 320 km on Earth). */
  readonly meshBelow?: number
  /** Altitude / radius above which only the disc draws (default 0.3). */
  readonly discAbove?: number
}

export interface LodBlend {
  /** Opacity of the disc (`PlanetDisc.opacity`). */
  readonly disc: number
  /** Opacity of the patches (`UniverseFrame.planets[].opacity`). */
  readonly mesh: number
}

/** Which renderer draws a planet at `altitudeM` above a surface of radius `radiusM`. */
export function planetLodBlend(altitudeM: number, radiusM: number, options: LodBlendOptions = {}): LodBlend {
  const lo = options.meshBelow ?? .05, hi = options.discAbove ?? .3
  if (!(hi > lo && lo > 0)) throw new RangeError('planetLodBlend needs 0 < meshBelow < discAbove')
  const h = altitudeM / radiusM
  if (h <= lo) return {disc: 0, mesh: 1}
  if (h >= hi) return {disc: 1, mesh: 0}
  const t = Math.log(h / lo) / Math.log(hi / lo), s = t * t * (3 - 2 * t)
  return {disc: s, mesh: 1 - s}
}

export interface DiscPlanet {
  readonly centre: Vec3d
  readonly radiusM: number
  /** Body-fixed → universe rotation, column-major 3 × 3 (default identity). Body-fixed: +X 0° E, +Y 90° E, +Z north. */
  readonly orientation?: ArrayLike<number>
}

export interface DiscPlacement {
  /** Disc centre and radius in top-down CSS or buffer pixels (those of `width`/`height`). */
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly lens: SphereLens
  /** Light direction in the disc's view axes (+x right, +y up, +z toward the viewer), from `sunDirection`. */
  readonly light?: [number, number, number]
  /** False when the planet is behind the eye. */
  readonly visible: boolean
}

/**
 * The `PlanetDisc` fields that place a planet for the universe camera: `lens` (centre relative to the eye in radii,
 * camera axes, focal length), `x`/`y`/`radius` and `light`. The lens axes follow the disc's body frame (+X 90° E,
 * +Y north, +Z 0° E), converted from this module's body-fixed frame.
 */
export function planetDiscForCamera(camera: UniverseCamera, planet: DiscPlanet, width: number, height: number, sunDirection?: Vec3d): DiscPlacement {
  const R = planet.radiusM
  const centre = camera.toCamera(planet.centre)
  const lensCentre: [number, number, number] = [centre[0] / R, centre[1] / R, centre[2] / R]
  const m = planet.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const q = camera.orientation, inverse = [-q[0], -q[1], -q[2], q[3]]
  // A universe direction in camera axes (no translation).
  const toCam = (v: Vec3d): [number, number, number] => {const c = quatRotate(inverse, v); return [c[0], c[1], c[2]]}
  const axis = (k: number) => toCam([m[k * 3], m[k * 3 + 1], m[k * 3 + 2]])
  const east90 = axis(1), north = axis(2), east0 = axis(0)
  const focal = height / 2 / Math.tan(camera.fovY / 2)
  const lens: SphereLens = {center: lensCentre, x: width / 2, y: height / 2, focal, axes: [east90, north, east0]}
  const distance = Math.hypot(...lensCentre)
  const visible = lensCentre[2] < 0 || distance < 1
  const depth = Math.max(1e-9, -lensCentre[2])
  const x = width / 2 + focal * lensCentre[0] / depth, y = height / 2 - focal * lensCentre[1] / depth
  const radius = focal / Math.sqrt(Math.max(1e-12, distance * distance - 1))
  return {x, y, radius, lens, visible, light: sunDirection ? toCam(sunDirection) : undefined}
}
