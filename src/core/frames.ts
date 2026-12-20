// The formulas by which the view culling knows a map (`sphereView(...).frame` of `/overlays`), one unit a map, so that
// a bundle carries the formulas of the maps it registers and no other. Nothing here runs at the top of the module.
import {geoEqualEarthRaw, geoEquirectangularRaw, geoMercatorRaw, geoNaturalEarth1Raw, geoOrthographicRaw, type GeoProjection} from 'd3-geo'

/**
 * The formula of a map, of the turned longitude and latitude in radians, in units of its scale with y up, as d3 writes
 * the raw projection; and the shape the view culling takes it to have:
 *
 * - `azimuthal`: a point whose turned unit vector is (X, Y, Z) goes to s(X) times (Y, Z), with s positive and falling
 *   as X grows. Known only under a clip circle, as d3 makes such a map;
 * - `pseudocylindrical`: x is the longitude times f of the latitude and y is g of the latitude, with g rising and f
 *   even and falling away from the equator;
 * - `monotone`: x is odd in the longitude and even in the latitude, y the other way round; x rises with the longitude
 *   and its size falls away from the equator, and y rises with the latitude and its size away from the middle
 *   meridian (Winkel tripel, Aitoff, Hammer). Pseudocylindrical maps have this shape too, and are read faster as such.
 *
 * - `interrupted`: a map cut into lobes along meridians as well (`lobeClip` of `/projections`, since 0.18.0), whose
 *   frame reads the projections whose preclip is its clip (`read`), and judges a box lobe by lobe;
 * - `conic` and `transverse`: frames that read their own bounds (`read`, a `FrameReading` for a projection): d3's three
 *   conic maps with any standard parallels, and transverse Mercator, which d3 makes on the sphere turned a quarter turn
 *   more than `rotate()` reports (`roll`). `raw` is then the formula for d3's default settings; the culling takes the
 *   formula of the reading.
 *
 * Registering a frame asserts that shape: the culling leaves out what the formula puts beyond the clip rectangle, so
 * a formula that does not have it can leave out what d3 draws. `tests/unit/frame-maps.spec.ts` samples the
 * fourteen frames of the library for it, and `tests/unit/frame-conic.spec.ts` the four that read their own bounds.
 */
export interface ProjectionFrame {
  shape: 'azimuthal' | 'pseudocylindrical' | 'monotone' | 'conic' | 'transverse' | 'interrupted'
  raw(lambda: number, phi: number): [number, number]
  /** The reading of this frame for a projection, or null when the frame is not the projection's (`FrameReading`). */
  read?(projection: GeoProjection): FrameReading | null
  /** Degrees by which the map turns the sphere about the middle of the map beyond the third angle `rotate()` reports. */
  roll?: number
}

/** The clip rectangle as the culling gives it to a reading: x and y beyond which a point lies off it, in units of the scale with y up. */
export interface FrameBox {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * What a frame that reads its own bounds reads of the map a projection draws: the formula, in units of the scale with
 * y up, of the turned longitude and latitude in radians; whether every point of a box of turned longitudes from
 * `west` to `east` and sines of latitude from `least` to `most` lies beyond a side of the rectangle (the culling gives
 * it the box of a cap that keeps clear of the poles and of the cut); and the share of the sphere the rectangle shows.
 * The code of such a frame comes into a bundle with the frame, not with the culling.
 */
export interface FrameReading {
  raw(lambda: number, phi: number): [number, number]
  beyond(frame: FrameBox, west: number, east: number, least: number, most: number): boolean
  share(frame: FrameBox): number
  /**
   * The share of the sphere from which a view gives a line it has not prepared yet to d3 as it is, where it can
   * prepare it in idle time (`LINES_WHOLE_FIRST` of `/overlays`, 0.4, when absent): measured per map, as the share
   * below which judging a line the first time costs less than drawing it whole (`docs/frames-core-0155.md`).
   */
  first?: number
}

// The frames of the core five, which their definitions carry (`ProjectionDefinition.frame`). The shape is written once.
const pseudocylindrical = 'pseudocylindrical'
export const equalEarthFrame: ProjectionFrame = {shape: pseudocylindrical, raw: geoEqualEarthRaw}
export const mercatorFrame: ProjectionFrame = {shape: pseudocylindrical, raw: geoMercatorRaw}
export const orthographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoOrthographicRaw}
export const equirectangularFrame: ProjectionFrame = {shape: pseudocylindrical, raw: geoEquirectangularRaw}
export const naturalEarthFrame: ProjectionFrame = {shape: pseudocylindrical, raw: geoNaturalEarth1Raw}

/** The registered frames, in the order registered. */
const registered: ProjectionFrame[] = []

/**
 * Make the view culling know maps by these formulas. `createProjection` registers the frame of each projection it
 * makes, and `registerProjection` the frame of a definition; a site that makes its d3 projections itself registers
 * the frames of the maps it draws. Registering a frame again changes nothing. A map whose frame is not registered is
 * culled by its clip circle and the cap of what its clip rectangle shows, as any other map: what d3 draws is the
 * same, and more of what lies off the map is given to d3. Returns the undo (0.48): it takes out the frames this call
 * added, not those registered before it.
 */
export function registerProjectionFrame(...frames: ProjectionFrame[]): () => void {
  const added: ProjectionFrame[] = []
  for (const frame of frames) if (!registered.includes(frame)) {registered.push(frame); added.push(frame)}
  return () => {
    for (const frame of added) {const at = registered.indexOf(frame); if (at >= 0) registered.splice(at, 1)}
    added.length = 0
  }
}

/** The registered frames: the azimuthal ones, then the others, each in the order registered. */
export function registeredProjectionFrames(): readonly ProjectionFrame[] {
  return [...registered.filter(frame => frame.shape === 'azimuthal'), ...registered.filter(frame => frame.shape !== 'azimuthal')]
}

/** The registered frames in the order registered: the list itself, for the culling to read. */
export const projectionFrames: readonly ProjectionFrame[] = registered
