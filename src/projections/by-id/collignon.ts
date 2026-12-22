// Collignon alone: the entry `@dajiaohuang/orbcraft/projections/collignon`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import {collignonRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

const raw = /* @__PURE__ */ collignonRaw()

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-5.0132565493, -1.772453851], [5.0132565493, 0.73417442373]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'collignon' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'collignon', name: {en: 'Collignon', zh: '科利尼翁'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw).scale(95.6464).center([0, 30]), camera: 'rotate', centreScale: 1.0000000000368634, bounds: () => bounds,
}
/**
 * Makes 'collignon' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
