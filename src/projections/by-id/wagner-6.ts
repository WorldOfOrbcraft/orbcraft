// Wagner VI alone: the entry `@dajiaohuang/orbcraft/projections/wagner-6`.
import {geoProjection} from 'd3-geo'
import {ellipticParallelsRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ ellipticParallelsRaw(1)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const wagner6Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'wagner-6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-6', name: {en: 'Wagner VI', zh: '瓦格纳 VI'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(152.63), camera: 'rotate', centreScale: 1, frame: wagner6Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
