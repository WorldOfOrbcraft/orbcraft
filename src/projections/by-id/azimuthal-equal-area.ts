// Lambert azimuthal equal-area alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equal-area`.
import {geoProjection, geoAzimuthalEqualAreaRaw as azimuthalEqualAreaRaw} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const azimuthalEqualAreaFrame: ProjectionFrame = {shape: 'azimuthal', raw: azimuthalEqualAreaRaw}

// The disc of radius 2 sin(180° / 2) = 2, as a closed form: d3 clips the map at 180° − 0.001°, and measureUnitBounds
// measures 2.0000000144 (the error of its sampling of the clip circle); a unit test holds the two together.
const bounds: UnitBounds = [[-2, -2], [2, 2]]
// centreScale: the scale at the middle of the disc, as matchZoom's table has it (src/core/projection.ts).
/** The definition `/projections` holds for 'azimuthal-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'azimuthal-equal-area', name: {en: 'Lambert azimuthal equal-area', zh: '兰伯特方位等积'}, family: 'azimuthal', properties: ['equal-area'],
  create: () => geoProjection(azimuthalEqualAreaRaw).scale(124.75).clipAngle(180 - 1e-3), camera: 'rotate', centreScale: 1, frame: azimuthalEqualAreaFrame, bounds: () => bounds,
}
/**
 * Makes 'azimuthal-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
