// Fahey alone: the entry `@dajiaohuang/orbcraft/projections/fahey`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import {faheyRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ faheyRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const faheyFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5734420446, -1.8191520443], [2.5734420446, 1.8191520443]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'fahey' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'fahey', name: {en: 'Fahey', zh: '费伊'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(137.152), camera: 'rotate', centreScale: 0.8631807794292586, frame: faheyFrame, bounds: () => bounds,
}
/**
 * Makes 'fahey' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
