// Quartic authalic alone: the entry `@dajiaohuang/orbcraft/projections/quartic-authalic`. Since 0.49 (docs/guides/projection-tools.md).
// Snyder's sine series, PROJ qua_aut (sts.cpp); d3-geo-projection's hammerRaw(Infinity).
import {geoProjection} from 'd3-geo'
import {sineSeriesRaw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ sineSeriesRaw(2, 2)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const quarticAuthalicFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.4142135624], [3.1415926536, 1.4142135624]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'quartic-authalic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'quartic-authalic', name: {en: 'Quartic authalic', zh: '四次等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999999999999365, frame: quarticAuthalicFrame, bounds: () => bounds,
}
/**
 * Makes 'quartic-authalic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
