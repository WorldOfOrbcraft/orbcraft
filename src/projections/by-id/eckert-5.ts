// Eckert V alone: the entry `@dajiaohuang/orbcraft/projections/eckert-5`.
import {geoProjection} from 'd3-geo'
import {eckert5Raw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ eckert5Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const eckert5Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7709649676, -1.3854824838], [2.7709649676, 1.3854824838]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-5', name: {en: 'Eckert V', zh: '埃克特 V'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(173.044), camera: 'rotate', centreScale: .882025543449, frame: eckert5Frame, bounds: () => bounds,
}
/**
 * Makes 'eckert-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
