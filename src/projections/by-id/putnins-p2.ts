// Putniņš P2 alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p2`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp2 (putp2.cpp).
import {geoProjection} from 'd3-geo'
import {putnins2Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins2Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP2Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9765019597, -1.4882473359], [2.9765019597, 1.4882473359]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p2', name: {en: 'Putniņš P2', zh: '普特宁什 P2'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999998633361213, frame: putninsP2Frame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
