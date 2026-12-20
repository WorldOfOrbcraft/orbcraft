// Putniņš P4′ alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p4p`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp4p (putp4p.cpp).
import {geoProjection} from 'd3-geo'
import {putnins4Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins4Raw(0.874038744, 3.883251825)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP4pFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7458736972, -1.3729368481], [2.7458736972, 1.3729368481]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p4p' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p4p', name: {en: 'Putniņš P4′', zh: '普特宁什 P4′'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999999994412857, frame: putninsP4pFrame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p4p' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
