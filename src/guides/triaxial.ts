import {geoCircle} from 'd3-geo'
import type {LonLat} from '../core/types'
import {RAD as rad} from '../core/angles'

// A body shaped as a triaxial ellipsoid x²/a² + y²/b² + z²/c² = 1, for the guides that take a body
// (nightHemisphere, terminator, solarAltitude, scaleBar). Nothing here knows any body: the caller gives the radii.
//
// Coordinates are body-fixed, longitude east-positive from the a axis (the b axis at 90° E, the c axis north), and
// latitude of one of two kinds, which the caller states:
// - planetocentric: the direction of the point from the centre;
// - planetographic: the direction of the outward normal at the point (longitude too: on a triaxial body the
//   normal's longitude differs from the point's). IAU planetographic longitudes that grow westward must be turned
//   east-positive first.
//
// Night: the star is a point at infinity in a direction s. A surface point sees it at altitude h where
// sin h = n·s, n the unit normal. A convex body casts no shadow on itself, so night is n·s < −sin(depression):
// the points whose normals lie in a cap of angular radius 90° − depression round −s. Every convex surface point has
// one normal and every normal one point, so that cap of normals, carried to the surface, is the night exactly.

type Vec = [number, number, number]
const unit = ([lon, lat]: LonLat): Vec => {
  const l = lon * rad, p = lat * rad
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)]
}
const lonLat = ([x, y, z]: Vec): LonLat => [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]
const dot = (u: Vec, v: Vec) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
const scale = (u: Vec, k: number): Vec => [u[0] * k, u[1] * k, u[2] * k]

/** A triaxial ellipsoid: radii in metres along the body-fixed x (0° E), y (90° E) and z (north) axes. */
export interface TriaxialShape {
  a: number
  b: number
  c: number
  /** What the latitudes and longitudes given to and returned by the guides mean on this body (see above). */
  latitude: 'planetocentric' | 'planetographic'
}
export interface TriaxialEllipsoid extends Readonly<TriaxialShape> {
  /** The surface point at a position, body-fixed, in metres. */
  surfacePoint(at: LonLat): Vec
  /** The outward unit normal at a position. */
  normal(at: LonLat): Vec
  /** The position of a surface point (body-fixed, metres; any point on the ray from the centre for planetocentric). */
  position(point: Vec): LonLat
  /**
   * The surface's rate of change with longitude and with latitude at a position: metres per radian along the
   * parallel (east) and along the meridian (north), as vectors. Not orthogonal in general.
   */
  tangents(at: LonLat): {east: Vec; north: Vec}
  /** The star's altitude above the horizon (the plane normal to `normal(at)`), in degrees, for a star in the direction of `subsolar`. */
  altitude(subsolar: LonLat, at: LonLat): number
  /** The ring of `nightHemisphere` for this body: positions in d3's orientation round the night side, the first repeated last. */
  nightRing(subsolar: LonLat, depression: number, precision: number): LonLat[]
  /**
   * Metres on the ground per pixel at a position, along the parallel and along the meridian, for the pixel images
   * of a step east and north (`localFrame`), and whether the map's scale there is the same in every direction.
   */
  pixelScale(at: LonLat, frame: {east: [number, number]; north: [number, number]}): {east: number; north: number; isotropic: boolean}
}

/**
 * A triaxial ellipsoid for `nightHemisphere`, `terminator`, `solarAltitude` and `scaleBar`. The radii are the
 * caller's, in metres, along the axes of its body-fixed coordinates; `latitude` says which kind its coordinates
 * are. A sphere (a = b = c) gives the answers of the spherical guides.
 */
export function triaxialEllipsoid(shape: TriaxialShape): TriaxialEllipsoid {
  const {a, b, c, latitude} = shape
  if (![a, b, c].every(r => r > 0 && r < Infinity)) throw new RangeError('The radii a, b and c must be positive numbers of metres')
  if (latitude !== 'planetocentric' && latitude !== 'planetographic') throw new RangeError('latitude must be planetocentric or planetographic')
  const centric = latitude === 'planetocentric'
  const D: Vec = [1 / (a * a), 1 / (b * b), 1 / (c * c)], E: Vec = [a * a, b * b, c * c]
  const times = (u: Vec, v: Vec): Vec => [u[0] * v[0], u[1] * v[1], u[2] * v[2]]
  /** The surface point whose outward normal is the unit vector n. */
  const fromNormal = (n: Vec): Vec => scale(times(E, n), 1 / Math.sqrt(dot(times(E, n), n)))
  /** The surface point on the ray from the centre along u. */
  const fromRay = (u: Vec): Vec => scale(u, 1 / Math.sqrt(dot(times(D, u), u)))
  const normalAt = (p: Vec): Vec => {const g = times(D, p); return scale(g, 1 / Math.sqrt(dot(g, g)))}
  const surfacePoint = (at: LonLat) => centric ? fromRay(unit(at)) : fromNormal(unit(at))
  const normal = (at: LonLat) => centric ? normalAt(surfacePoint(at)) : unit(at)
  const position = (p: Vec) => lonLat(centric ? p : times(D, p))
  const tangents = (at: LonLat) => {
    // Derivatives of the direction u by longitude and by latitude, then of the surface point through it.
    const [lon, lat] = at, l = lon * rad, f = lat * rad
    const u = unit(at), ul: Vec = [-Math.cos(f) * Math.sin(l), Math.cos(f) * Math.cos(l), 0], uf: Vec = [-Math.sin(f) * Math.cos(l), -Math.sin(f) * Math.sin(l), Math.cos(f)]
    // p = M u / s with s = sqrt(uᵀ M' u): for a ray M = I and M' = D, for a normal M = M' = E.
    const M: Vec = centric ? [1, 1, 1] : E, Q = centric ? D : E
    const s = Math.sqrt(dot(times(Q, u), u))
    const d = (du: Vec): Vec => {
      const ds = dot(times(Q, u), du) / s
      return [(M[0] * du[0] * s - M[0] * u[0] * ds) / (s * s), (M[1] * du[1] * s - M[1] * u[1] * ds) / (s * s), (M[2] * du[2] * s - M[2] * u[2] * ds) / (s * s)]
    }
    return {east: d(ul), north: d(uf)}
  }
  return Object.freeze({
    a, b, c, latitude, surfacePoint, normal, position, tangents,
    altitude(subsolar: LonLat, at: LonLat) {
      return Math.asin(Math.max(-1, Math.min(1, dot(normal(at), unit(subsolar))))) / rad
    },
    nightRing(subsolar: LonLat, depression: number, precision: number) {
      const [lon, lat] = subsolar
      // The cap of normals round the direction away from the star, as a circle on the sphere of directions.
      const ring = geoCircle().center([lon > 0 ? lon - 180 : lon + 180, -lat]).radius(90 - depression).precision(precision)().coordinates[0] as LonLat[]
      if (!centric) return ring
      const out = ring.map(n => position(fromNormal(unit(n))))
      out[out.length - 1] = out[0]
      return out
    },
    pixelScale(at: LonLat, frame: {east: [number, number]; north: [number, number]}) {
      const {east, north} = tangents(at), cos = Math.cos(at[1] * rad)
      // Pixels per radian of longitude and of latitude: the frame gives them per radian of arc on the unit sphere.
      const ex = frame.east[0] * cos, ey = frame.east[1] * cos, [nx, ny] = frame.north
      const pe = Math.hypot(ex, ey), pn = Math.hypot(nx, ny), ge = Math.sqrt(dot(east, east)), gn = Math.sqrt(dot(north, north))
      // The same scale both ways and the same angle between them on the map as on the ground: a similarity.
      const isotropic = Math.abs(pe / ge / (pn / gn) - 1) < 1e-3 && Math.abs((ex * nx + ey * ny) / (pe * pn) - dot(east, north) / (ge * gn)) < 1e-3
      return {east: ge / pe, north: gn / pn, isotropic}
    },
  })
}
