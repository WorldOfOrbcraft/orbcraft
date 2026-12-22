// Kavrayskiy VII alone: the entry `@dajiaohuang/orbcraft/projections/kavrayskiy-7`.
import {geoProjection} from 'd3-geo'
import {ellipticParallelsRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ ellipticParallelsRaw(Math.sqrt(3) / 2)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const kavrayskiy7Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.5707963268], [2.7206990464, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'kavrayskiy-7' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'kavrayskiy-7', name: {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}, family: 'pseudocylindrical', properties: [],
  create: () => geoProjection(raw).scale(158.837), camera: 'rotate', centreScale: .930604859102, frame: kavrayskiy7Frame, bounds: () => bounds,
}
/**
 * Makes 'kavrayskiy-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
