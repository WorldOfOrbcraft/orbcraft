// Natural Earth II alone: the entry `@dajiaohuang/orbcraft/projections/natural-earth-2`.
import {geoNaturalEarth2, geoNaturalEarth2Raw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const naturalEarth2Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoNaturalEarth2Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6615258802, -1.4242291688], [2.6615258802, 1.4242291688]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'natural-earth-2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'natural-earth-2', name: {en: 'Natural Earth II', zh: '自然地球 II'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: geoNaturalEarth2, camera: 'rotate', centreScale: .9258575795985, frame: naturalEarth2Frame, bounds: () => bounds,
}
/**
 * Makes 'natural-earth-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
