// Eclipse shadows on a 2D map, on the CPU: the surface direction under every pixel of a map, kept while the map does
// not change, and the eclipse field (`createEclipseField`, `eclipseVisibility` of ./eclipse) read over it
// (docs/eclipse-map.md). The shadow model is ./eclipse's: nothing here re-derives it.
//
// Direction grids and their cache are also used by independent image layers.
import type {MapPixelGrid} from './mapGrid'
import {eclipseVisibility, type EclipseField} from './eclipse'

export * from './mapGrid'
export * from './mapGridCache'

/** The receiving body: radii in metres along x (0° E), y (90° E), z (north), and what its latitudes mean (`triaxialEllipsoid`). */
export interface EclipseMapShape {
  a: number
  b: number
  c: number
  latitude: 'planetocentric' | 'planetographic'
}

/** A sphere shading the receiver: centre relative to the receiver's centre and radius, in the pass's length unit. */
export interface EclipseMapSphere {
  x: number
  y: number
  z: number
  radius: number
}

/**
 * Culling cones of one caster: the outer tangent cone of the light and the caster (the penumbra) and the inner one
 * (umbra and antumbra). The penumbra's slope is widened by `ECLIPSE_CONE_MARGIN`; the pass widens the radii by it too,
 * so that the test never drops a shaded pixel.
 */
export interface EclipseCone {
  /** Index of the caster in the list given to `eclipseCones`. */
  index: number
  /** Caster centre. */
  c: readonly [number, number, number]
  /** Unit vector from the light's centre through the caster's. */
  u: readonly [number, number, number]
  radius: number
  /** Growth per unit length behind the caster of the widened penumbra's and of the umbra's radius. */
  penumbraSlope: number
  umbraSlope: number
}

/** Widening of the culling cones: 2 %, far beyond the float32 rounding of the field. */
export const ECLIPSE_CONE_MARGIN = 0.02

/** The culling cones of every caster that lies apart from the light; one length unit throughout. */
export function eclipseCones(light: EclipseMapSphere, casters: readonly EclipseMapSphere[]): EclipseCone[] {
  const cones: EclipseCone[] = []
  const R = light.radius
  casters.forEach((caster, index) => {
    const ax = caster.x - light.x, ay = caster.y - light.y, az = caster.z - light.z
    const distance = Math.hypot(ax, ay, az), r = caster.radius
    if (!(distance > R + r)) return
    const outer = (R + r) / Math.sqrt(distance * distance - (R + r) ** 2)
    const inner = (R - r) / Math.sqrt(distance * distance - (R - r) ** 2)
    cones.push({index, c: [caster.x, caster.y, caster.z], u: [ax / distance, ay / distance, az / distance], radius: r,
      penumbraSlope: outer * (1 + ECLIPSE_CONE_MARGIN), umbraSlope: inner})
  })
  return cones
}

/** What `eclipseMapPass` reads besides the field and the grid. Lengths in one unit (`unitMetres` metres each). */
export interface EclipseMapGeometry {
  /** Radius of the receiver: the field's unit. */
  receiverRadius: number
  /** The light's centre relative to the receiver's, and its radius. */
  light: EclipseMapSphere
  /** From `eclipseCones` of the same light and casters. */
  cones: readonly EclipseCone[]
  /** Metres per length unit (1000 for km). */
  unitMetres: number
  /** Visibility below which a pixel counts as shaded (default 1 − 1e-6: float32 rounding at the cone's edge). */
  threshold?: number
}

/** Per pixel: −1 off the map, −2 night (the whole light below the horizon), else the uncovered fraction (1 outside every cone). */
export interface EclipseMapScratch {
  visibility: Float32Array
  /** 1 where the pixel lies in some widened umbra or antumbra cone and is shaded: the candidates for a central eclipse. */
  core: Uint8Array
}

export interface EclipseMapStats {
  /** Pixels on the map. */
  pixels: number
  /** Pixels the cones let through to the field. */
  evaluated: number
  /** Pixels with visibility below the threshold. */
  shaded: number
  /** Pixels flagged in `core`. */
  cores: number
  /** Lowest visibility, 1 when nothing is shaded. */
  minimum: number
}

/**
 * The surface point in metres under the unit direction (ux, uy, uz), as `triaxialEllipsoid(shape).surfacePoint` of
 * that direction's longitude and latitude: fromRay(u) = u / √(uᵀDu) for planetocentric latitudes, fromNormal(u) =
 * Eu / √(uᵀEu) for planetographic ones, D = diag(1/a², 1/b², 1/c²), E = diag(a², b², c²); same operations, same order.
 */
function surfaceMetres(centric: boolean, a2: number, b2: number, c2: number, ux: number, uy: number, uz: number, out: Float64Array) {
  if (centric) {
    const s = 1 / Math.sqrt(1 / a2 * ux * ux + 1 / b2 * uy * uy + 1 / c2 * uz * uz)
    out[0] = ux * s; out[1] = uy * s; out[2] = uz * s
  } else {
    const s = 1 / Math.sqrt(a2 * ux * ux + b2 * uy * uy + c2 * uz * uz)
    out[0] = a2 * ux * s; out[1] = b2 * uy * s; out[2] = c2 * uz * s
  }
}

/**
 * The eclipse field over a grid: per pixel the surface point of `shape` under the grid's direction (as
 * `triaxialEllipsoid().surfacePoint`), the cone test, the horizon test (the outward normal, as
 * `triaxialEllipsoid().normal`) and `eclipseVisibility`. Writes `scratch` (made or reused) and returns it with counts.
 */
export function eclipseMapPass(field: EclipseField, grid: MapPixelGrid, shape: EclipseMapShape, geometry: EclipseMapGeometry,
  scratch?: EclipseMapScratch): EclipseMapStats & {scratch: EclipseMapScratch} {
  const n = grid.width * grid.height
  const work = scratch && scratch.visibility.length === n && scratch.core.length === n ? scratch : {visibility: new Float32Array(n), core: new Uint8Array(n)}
  const vis = work.visibility, core = work.core
  vis.fill(-1); core.fill(0)
  const {receiverRadius: radius, light, cones, unitMetres} = geometry
  const threshold = geometry.threshold ?? 1 - 1e-6
  const sunSine = light.radius / Math.hypot(light.x, light.y, light.z)
  const stats: EclipseMapStats = {pixels: 0, evaluated: 0, shaded: 0, cores: 0, minimum: 1}
  const {valid, unit} = grid
  const centric = shape.latitude === 'planetocentric'
  const a2 = shape.a * shape.a, b2 = shape.b * shape.b, c2 = shape.c * shape.c
  const slack = 1e-6 * radius, widen = 1 + ECLIPSE_CONE_MARGIN
  const S = 9, cc = new Float64Array(cones.length * S)
  cones.forEach((cone, k) => cc.set([cone.c[0], cone.c[1], cone.c[2], cone.u[0], cone.u[1], cone.u[2], cone.radius, cone.penumbraSlope, cone.umbraSlope], S * k))
  const m = new Float64Array(3)
  for (let i = 0; i < n; i++) {
    if (!valid[i]) continue
    stats.pixels++
    vis[i] = 1
    const ux = unit[3 * i], uy = unit[3 * i + 1], uz = unit[3 * i + 2]
    surfaceMetres(centric, a2, b2, c2, ux, uy, uz, m)
    const px = m[0] / unitMetres, py = m[1] / unitMetres, pz = m[2] / unitMetres
    let inside = false, central = false
    for (let q = 0; q < cc.length; q += S) {
      const wx = px - cc[q], wy = py - cc[q + 1], wz = pz - cc[q + 2]
      const t = wx * cc[q + 3] + wy * cc[q + 4] + wz * cc[q + 5]
      if (!(t > 0)) continue
      const lx = wx - t * cc[q + 3], ly = wy - t * cc[q + 4], lz = wz - t * cc[q + 5]
      const lateral = Math.sqrt(lx * lx + ly * ly + lz * lz), r = cc[q + 6]
      if (lateral > r * widen + t * cc[q + 7] + slack) continue
      inside = true
      if (lateral <= Math.abs(r - t * cc[q + 8]) * widen + slack) central = true
    }
    if (!inside) continue
    // The light entirely below the horizon: night, not eclipse. triaxialEllipsoid's normal: the unit gradient
    // D·p at the point (planetocentric) or the direction itself (planetographic).
    let nx = ux, ny = uy, nz = uz
    if (centric) {
      const gx = 1 / a2 * m[0], gy = 1 / b2 * m[1], gz = 1 / c2 * m[2], k = 1 / Math.sqrt(gx * gx + gy * gy + gz * gz)
      nx = gx * k; ny = gy * k; nz = gz * k
    }
    const sx = light.x - px, sy = light.y - py, sz = light.z - pz
    if ((nx * sx + ny * sy + nz * sz) / Math.sqrt(sx * sx + sy * sy + sz * sz) < -sunSine) { vis[i] = -2; continue }
    stats.evaluated++
    const v = eclipseVisibility(field, px / radius, py / radius, pz / radius)
    vis[i] = v
    if (v < threshold) {
      stats.shaded++
      if (v < stats.minimum) stats.minimum = v
      if (central) { core[i] = 1; stats.cores++ }
    }
  }
  return {...stats, scratch: work}
}

/** The surface point (in `unitMetres` units) under pixel `i` of a grid, exactly as `eclipseMapPass` places it; null off the map. */
export function eclipseMapPoint(grid: MapPixelGrid, shape: EclipseMapShape, i: number, unitMetres: number): [number, number, number] | null {
  if (!grid.valid[i]) return null
  const u = grid.unit, m = new Float64Array(3)
  surfaceMetres(shape.latitude === 'planetocentric', shape.a * shape.a, shape.b * shape.b, shape.c * shape.c, u[3 * i], u[3 * i + 1], u[3 * i + 2], m)
  return [m[0] / unitMetres, m[1] / unitMetres, m[2] / unitMetres]
}
