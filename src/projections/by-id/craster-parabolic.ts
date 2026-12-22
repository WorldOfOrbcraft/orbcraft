// Craster parabolic alone: the entry `@dajiaohuang/orbcraft/projections/craster-parabolic`.
import {geoProjection} from 'd3-geo'
import {crasterRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ crasterRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const crasterParabolicFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.0699801239, -1.534990062], [3.0699801239, 1.534990062]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'craster-parabolic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'craster-parabolic', name: {en: 'Craster parabolic', zh: '克拉斯特抛物线'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw).scale(156.19), camera: 'rotate', centreScale: 1, frame: crasterParabolicFrame, bounds: () => bounds,
}
/**
 * Makes 'craster-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
