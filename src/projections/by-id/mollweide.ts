// Mollweide alone: the entry `@dajiaohuang/orbcraft/projections/mollweide`.
import {geoProjection} from 'd3-geo'
import {mollweideRaw} from '../raws'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ mollweideRaw()
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const mollweideFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'mollweide' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mollweide', name: {en: 'Mollweide', zh: '摩尔威德'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw).scale(169.529), camera: 'rotate', centreScale: 1, frame: mollweideFrame, bounds: () => bounds,
}
/**
 * Makes 'mollweide' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
