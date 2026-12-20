// Putniņš P6 alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p6`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp6 (putp6.cpp).
import {geoProjection} from 'd3-geo'
import {putnins6Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins6Raw(1.01346, 0.9191, 4, 2.1471437182129378784, 2)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP6Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1838784908, -1.5919278973], [3.1838784908, 1.5919278973]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p6', name: {en: 'Putniņš P6', zh: '普特宁什 P6'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1.0000005727503456, frame: putninsP6Frame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
