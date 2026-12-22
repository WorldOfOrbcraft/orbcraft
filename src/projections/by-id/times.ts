// Times alone: the entry `@dajiaohuang/orbcraft/projections/times`.
import {geoProjection} from 'd3-geo'
import {timesRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ timesRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const timesFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.3399210403, -1.70711], [2.3399210403, 1.70711]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'times' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'times', name: {en: 'Times', zh: '泰晤士'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(146.153), camera: 'rotate', centreScale: .797336086666, frame: timesFrame, bounds: () => bounds,
}
/**
 * Makes 'times' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
