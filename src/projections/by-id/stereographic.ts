// Stereographic alone: the entry `@dajiaohuang/orbcraft/projections/stereographic`.
import {geoProjection, geoStereographicRaw as stereographicRaw} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const stereographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: stereographicRaw}

// The disc of radius tan(142° / 2), as a closed form, out to the clip angle (measureUnitBounds measures
// 2.9042107954, inside it); a unit test holds the two together.
const bounds: UnitBounds = [[-2.904210877675822, -2.904210877675822], [2.904210877675822, 2.904210877675822]]
// centreScale: the scale at the middle of the disc, as matchZoom's table has it (src/core/projection.ts).
/** The definition `/projections` holds for 'stereographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'stereographic', name: {en: 'Stereographic', zh: '球面投影（立体）'}, family: 'azimuthal', properties: ['conformal'],
  create: () => geoProjection(stereographicRaw).scale(250).clipAngle(142), camera: 'rotate', centreScale: .5, frame: stereographicFrame, bounds: () => bounds,
}
/**
 * Makes 'stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
