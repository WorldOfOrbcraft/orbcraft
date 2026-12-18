// Boggs eumorphic alone: the entry `@dajiaohuang/orbcraft/projections/boggs-eumorphic`.
import {geoBoggs, geoBoggsRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const boggsEumorphicFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoBoggsRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9809051428, -1.4904481262], [2.9809051428, 1.4904481262]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'boggs-eumorphic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'boggs-eumorphic', name: {en: 'Boggs eumorphic', zh: '博格斯等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoBoggs, camera: 'rotate', centreScale: 1.000000174002, frame: boggsEumorphicFrame, bounds: () => bounds,
}
/**
 * Makes 'boggs-eumorphic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
