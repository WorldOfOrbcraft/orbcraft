// Wagner II alone: the entry `@dajiaohuang/orbcraft/projections/wagner-2`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ wag2 (wag2.cpp).
import {geoProjection} from 'd3-geo'
import {wagner2Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ wagner2Raw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const wagner2Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9054391339, -1.4527141116], [2.9054391339, 1.4527141116]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'wagner-2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-2', name: {en: 'Wagner II', zh: '瓦格纳 II'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999959017914242, frame: wagner2Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
