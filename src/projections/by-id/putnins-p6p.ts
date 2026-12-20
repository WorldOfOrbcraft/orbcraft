// Putniņš P6′ alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p6p`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp6p (putp6.cpp).
import {geoProjection} from 'd3-geo'
import {putnins6Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins6Raw(0.44329, 0.80404, 6, 5.61125, 3)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP6pFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7852732149, -1.3926400075], [2.7852732149, 1.3926400075]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p6p' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p6p', name: {en: 'Putniņš P6′', zh: '普特宁什 P6′'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999944876074276, frame: putninsP6pFrame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p6p' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
