// Putniņš P5 alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p5`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp5 (putp5.cpp).
import {geoProjection} from 'd3-geo'
import {putnins5Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins5Raw(2, 1)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP5Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1838784908, -1.5919392454], [3.1838784908, 1.5919392454]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p5', name: {en: 'Putniņš P5', zh: '普特宁什 P5'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1.01346, frame: putninsP5Frame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
