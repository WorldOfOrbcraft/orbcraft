// Winkel I alone: the entry `@dajiaohuang/orbcraft/projections/winkel-1`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ wink1 (wink1.cpp), standard parallel arccos(2/π) ≈ 50.46°.
import {geoProjection} from 'd3-geo'
import {winkel1Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ winkel1Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const winkel1Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5707963268, -1.5707963268], [2.5707963268, 1.5707963268]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'winkel-1' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'winkel-1', name: {en: 'Winkel I', zh: '温克尔 I'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.904604823214972, frame: winkel1Frame, bounds: () => bounds,
}
/**
 * Makes 'winkel-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
