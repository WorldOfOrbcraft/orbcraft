// Putniņš P3′ alone: the entry `@dajiaohuang/orbcraft/projections/putnins-p3p`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ putp3p (putp3.cpp): a = 2 / π².
import {geoProjection} from 'd3-geo'
import {putnins3Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins3Raw(0.20264236728467555)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const putninsP3pFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5066282722, -1.2533141361], [2.5066282722, 1.2533141361]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'putnins-p3p' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'putnins-p3p', name: {en: 'Putniņš P3′', zh: '普特宁什 P3′'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.79788456, frame: putninsP3pFrame, bounds: () => bounds,
}
/**
 * Makes 'putnins-p3p' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
