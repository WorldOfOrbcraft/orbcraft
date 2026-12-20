// Wagner I (Kavrayskiy VI) alone: the entry `@dajiaohuang/orbcraft/projections/wagner-1`. Since 0.49 (docs/guides/projection-tools.md).
// Urmaev's flat-polar sinusoidal with n = √3 / 2 (PROJ wag1, urmfps.cpp).
import {geoProjection} from 'd3-geo'
import {urmaevRaw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ urmaevRaw(0.8660254037844386)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const wagner1Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7563789672, -1.3781894836], [2.7563789672, 1.3781894836]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'wagner-1' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-1', name: {en: 'Wagner I (Kavrayskiy VI)', zh: '瓦格纳 I（卡夫赖斯基 VI）'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999999999988191, frame: wagner1Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
