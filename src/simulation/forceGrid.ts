// Read-only view of the published grid. A renderer can consume these helpers
// without linking the integrator or its native backend into a map-only application.
import type {PlanetForces} from './planetForces'
import {tangentDestination} from '../core/sphereMath'

/** Trace a material sample backwards on a sphere. Geographic coordinates in degrees,
 * signed east/north angular displacements in radians. The reusable output stores lon, lat. */
export function advectedLonLat(lon:number, lat:number, east:number, north:number, out:Float64Array) {
  if (out.length < 2) throw RangeError('Expected a longitude and latitude output buffer')
  const d2 = east*east + north*north
  if (!(d2 > 0) || !Number.isFinite(d2)) {out[0] = lon; out[1] = lat; return out}
  const d = Math.sqrt(d2), k = Math.sin(d)/d
  return tangentDestination(lon,lat,east*k,north*k,Math.cos(d),out)
}

/** Cell-centred DEM in metres to a simulation bed. Average each disjoint block
 * of nodes with equal weight, omitting missing values. The result is independent
 * of the source. An entirely unobserved cell remains NaN. */
export function reduceForceBed(heights:Int16Array, width:number, height:number, factor:number, noData=-32768) {
  if (!Number.isSafeInteger(factor) || factor < 1 || !Number.isSafeInteger(width) || width < 1 ||
      !Number.isSafeInteger(height) || height < 1 || width%factor || height%factor || heights.length !== width*height)
    throw RangeError('Expected a complete height grid divisible into square blocks')
  const out = new Float32Array(width/factor * (height/factor))
  let j = 0
  for (let y=0;y<height;y+=factor) for (let x=0;x<width;x+=factor) {
    let sum = 0, count = 0
    for (let iy=0;iy<factor;iy++) {
      const start = (y+iy)*width+x
      for (let i=start;i<start+factor;i++) {
        const h = heights[i]
        if (h !== noData) {sum += h; count++}
      }
    }
    out[j++] = count ? sum/count : NaN
  }
  return out
}

/** The transported pattern: displacement of each cell's texture origin, in radians in the cell's tangent plane. */
export interface SurfaceTransport {
  readonly width: number
  readonly height: number
  /** Angular displacement from the cell centre to the point of the reference texture now lying on it, eastward, radians.
   * Wind blowing east gives a negative value (the texture came from the west). Same grid and index as `PlanetForces`. */
  readonly east: Float32Array
  /** The same displacement, northward, radians. */
  readonly north: Float32Array
  /** Bumped whenever `east` / `north` changed by more than `settleRad` somewhere, and once when they settle back to zero. */
  readonly revision: number
  /** True while wind is moving the pattern or the displacement is still decaying. */
  readonly active: boolean
}

/** The surface transport of a forces object made by `createAdvectedForces` (or any wrapper that keeps its `transport`),
 * or undefined. Judged by structure, so it works across bundles and copies of this module. */
export function surfaceTransportOf(forces: Pick<PlanetForces, 'width' | 'height'> | null | undefined): SurfaceTransport | undefined {
  const t = (forces as {transport?: unknown} | null | undefined)?.transport as Partial<SurfaceTransport> | undefined
  if (!t || typeof t !== 'object') return undefined
  const {east, north, revision, width, height} = t
  const isF32 = (v: unknown): v is Float32Array => ArrayBuffer.isView(v) && Object.prototype.toString.call(v) === '[object Float32Array]'
  if (!isF32(east) || !isF32(north) || east.length !== north.length || typeof revision !== 'number') return undefined
  if (typeof width !== 'number' || typeof height !== 'number' || width * height !== east.length) return undefined
  return t as SurfaceTransport
}

/** Where on the reference texture cell (x, y) now reads: east-positive longitude and north-positive latitude, degrees.
 * The exponential map of the stored displacement; a zero displacement returns the cell centre. */
export function surfaceTransportOrigin(transport: Pick<SurfaceTransport, 'width' | 'height' | 'east' | 'north'>, x: number, y: number): {lon: number; lat: number} {
  const {width: W, height: H} = transport, i = y * W + x
  const p = advectedLonLat(-180 + (x + .5) * 360 / W, 90 - (y + .5) * 180 / H,
    transport.east[i], transport.north[i], new Float64Array(2))
  return {lon: p[0], lat: p[1]}
}
