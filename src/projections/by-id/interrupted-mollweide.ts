// Mollweide (interrupted) alone: the entry `@dajiaohuang/orbcraft/projections/interrupted-mollweide`.
// d3-geo-projection's lobes, cut at their seams (`defineInterruptedProjection`). Since 0.18.0 (docs/proj-0180.md).
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'
import {defineInterruptedProjection, frameOf, type Lobes} from '../lobes'
import {mollweideRaw} from '../raws'

/** The lobes, as d3-geo-projection 4.0 has them (degrees: west, centre and pole, east of each). */
const lobes: Lobes = [[[[-180, 0], [-100, 90], [-40, 0]], [[-40, 0], [30, 90], [180, 0]]], [[[-180, 0], [-160, -90], [-100, 0]], [[-100, 0], [-60, -90], [-20, 0]], [[-20, 0], [20, -90], [80, 0]], [[80, 0], [140, -90], [180, 0]]]]
// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
/** The definition `/projections` holds for 'interrupted-mollweide' (the same object): equal-area, camera `longitude`, with a frame. */
export const definition: ProjectionDefinition = /* @__PURE__ */ defineInterruptedProjection({
  id: 'interrupted-mollweide', name: {en: 'Mollweide (interrupted)', zh: '摩尔威德（分瓣）'}, raw: /* @__PURE__ */ mollweideRaw(), lobes, properties: ['equal-area'], bounds: () => bounds,
})
/** The frame by which the view culling knows the map, lobe by lobe (`interruptedFrame`); the definition carries it. */
export const interruptedMollweideFrame: ProjectionFrame = /* @__PURE__ */ frameOf(definition)
/**
 * Makes 'interrupted-mollweide' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
