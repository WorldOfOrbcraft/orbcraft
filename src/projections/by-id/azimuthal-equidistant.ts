// Azimuthal equidistant alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equidistant`.
import {geoProjection, geoAzimuthalEquidistantRaw as azimuthalEquidistantRaw} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const azimuthalEquidistantFrame: ProjectionFrame = {shape: 'azimuthal', raw: azimuthalEquidistantRaw}

// The disc of radius π (the antipode, 180° from the centre), as a closed form: d3 clips the map at 180° − 0.001°, and
// measureUnitBounds measures 3.1415752056, the radius of that clip circle; a unit test holds the two together.
const bounds: UnitBounds = [[-3.141592653589793, -3.141592653589793], [3.141592653589793, 3.141592653589793]]
// centreScale: the scale at the middle of the disc, as matchZoom's table has it (src/core/projection.ts).
/** The definition `/projections` holds for 'azimuthal-equidistant' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'azimuthal-equidistant', name: {en: 'Azimuthal equidistant', zh: '方位等距'}, family: 'azimuthal', properties: ['equidistant'],
  create: () => geoProjection(azimuthalEquidistantRaw).scale(79.4188).clipAngle(180 - 1e-3), camera: 'rotate', centreScale: 1, frame: azimuthalEquidistantFrame, bounds: () => bounds,
}
/**
 * Makes 'azimuthal-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
