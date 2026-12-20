// Wagner III alone: the entry `@dajiaohuang/orbcraft/projections/wagner-3`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ wag3 (wag3.cpp), true scale on the equator.
import {geoProjection} from 'd3-geo'
import {wagner3Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ wagner3Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const wagner3Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'wagner-3' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-3', name: {en: 'Wagner III', zh: '瓦格纳 III'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1, frame: wagner3Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
