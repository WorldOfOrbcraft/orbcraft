// Gnomonic alone: the entry `@dajiaohuang/orbcraft/projections/gnomonic`.
import {geoProjection, geoGnomonicRaw as gnomonicRaw} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const gnomonicFrame: ProjectionFrame = {shape: 'azimuthal', raw: gnomonicRaw}

// The disc of radius tan 60° = √3, as a closed form, out to the clip angle (measureUnitBounds measures 1.7320507378,
// inside it); a unit test holds the two together.
const bounds: UnitBounds = [[-1.7320508075688772, -1.7320508075688772], [1.7320508075688772, 1.7320508075688772]]
// centreScale: the scale at the middle of the disc, as matchZoom's table has it (src/core/projection.ts).
/** The definition `/projections` holds for 'gnomonic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gnomonic', name: {en: 'Gnomonic', zh: '心射'}, family: 'azimuthal', properties: [],
  create: () => geoProjection(gnomonicRaw).scale(144.049).clipAngle(60), camera: 'rotate', centreScale: 1, frame: gnomonicFrame, bounds: () => bounds,
}
/**
 * Makes 'gnomonic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
