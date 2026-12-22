// Eckert III alone: the entry `@dajiaohuang/orbcraft/projections/eckert-3`.
import {geoProjection} from 'd3-geo'
import {eckert3Raw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ eckert3Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const eckert3Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6530008564, -1.3265004282], [2.6530008564, 1.3265004282]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-3' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-3', name: {en: 'Eckert III', zh: '埃克特 III'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(180.739), camera: 'rotate', centreScale: .8444764006315, frame: eckert3Frame, bounds: () => bounds,
}
/**
 * Makes 'eckert-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
