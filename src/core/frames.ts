// The formulas by which the view culling knows a map (`sphereView(...).frame` of `/overlays`), one unit a map, so that
// a bundle carries the formulas of the maps it registers and no other. Nothing here runs at the top of the module.
import {geoEqualEarthRaw, geoEquirectangularRaw, geoMercatorRaw, geoNaturalEarth1Raw, geoOrthographicRaw} from 'd3-geo'

/**
 * The formula of a map, of the turned longitude and latitude in radians, in units of its scale with y up, as d3 writes
 * the raw projection; and the shape the view culling takes it to have:
 *
 * - `azimuthal`: a point whose turned unit vector is (X, Y, Z) goes to s(X) times (Y, Z), with s positive and falling
 *   as X grows. Known only under a clip circle, as d3 makes such a map;
 * - `pseudocylindrical`: x is the longitude times f of the latitude and y is g of the latitude, with g rising and f
 *   even and falling away from the equator.
 *
 * Registering a frame asserts that shape: the culling leaves out what the formula puts beyond the clip rectangle, so
 * a formula that does not have it can leave out what d3 draws. `tests/unit/frame-maps.spec.mjs` samples the
 * thirteen frames of the library for it.
 */
export interface ProjectionFrame {
  shape: 'azimuthal' | 'pseudocylindrical'
  raw(lambda: number, phi: number): [number, number]
}

// The frames of the core five, which their definitions carry (`ProjectionDefinition.frame`).
export const equalEarthFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoEqualEarthRaw}
export const mercatorFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoMercatorRaw}
export const orthographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoOrthographicRaw}
export const equirectangularFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoEquirectangularRaw}
export const naturalEarthFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoNaturalEarth1Raw}

// Azimuthal frames first when a map is looked up: those are tried only under a clip circle.
const azimuthal: ProjectionFrame[] = [], pseudocylindrical: ProjectionFrame[] = []

/**
 * Make the view culling know maps by these formulas. `createProjection` registers the frame of each projection it
 * makes, and `registerProjection` the frame of a definition; a site that makes its d3 projections itself registers
 * the frames of the maps it draws. Registering a frame again changes nothing. A map whose frame is not registered is
 * culled by its clip circle and the cap of what its clip rectangle shows, as any other map: what d3 draws is the
 * same, and more of what lies off the map is given to d3.
 */
export function registerProjectionFrame(...frames: ProjectionFrame[]): void {
  for (const frame of frames) {
    const list = frame.shape === 'azimuthal' ? azimuthal : pseudocylindrical
    if (!list.includes(frame)) list.push(frame)
  }
}

/** The registered frames: the azimuthal ones, then the pseudocylindrical ones, each in the order registered. */
export function registeredProjectionFrames(): readonly ProjectionFrame[] {return [...azimuthal, ...pseudocylindrical]}

/** The registered frames of one shape, in the order registered; the lists themselves, for the culling to read. */
export function projectionFramesOf(shape: ProjectionFrame['shape']): readonly ProjectionFrame[] {return shape === 'azimuthal' ? azimuthal : pseudocylindrical}
