// Eckert I alone: the entry `@dajiaohuang/orbcraft/projections/eckert-1`.
import {geoProjection} from 'd3-geo'
import {eckert1Raw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ eckert1Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const eckert1Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8944050183, -1.4472025092], [2.8944050183, 1.4472025092]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-1' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-1', name: {en: 'Eckert I', zh: '埃克特 I'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(165.664), camera: 'rotate', centreScale: .9213177319236, frame: eckert1Frame, bounds: () => bounds,
}
/**
 * Makes 'eckert-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
