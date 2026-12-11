// Boggs eumorphic (interrupted) alone: the entry `@dajiaohuang/orbcraft/projections/interrupted-boggs`.
// d3-geo-projection's lobes, cut at their seams (`defineInterruptedProjection`). Since 0.18.0 (docs/proj-0180.md).
import {geoBoggsRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {defineInterruptedProjection, type Lobes} from '../lobes'

/** The lobes, as d3-geo-projection 4.0 has them (degrees: west, centre and pole, east of each). */
const lobes: Lobes = [[[[-180, 0], [-100, 90], [-40, 0]], [[-40, 0], [30, 90], [180, 0]]], [[[-180, 0], [-160, -90], [-100, 0]], [[-100, 0], [-60, -90], [-20, 0]], [[-20, 0], [20, -90], [80, 0]], [[80, 0], [140, -90], [180, 0]]]]
// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9809051428, -1.4904481262], [2.9809051428, 1.4904481262]]
/** The definition `/projections` holds for 'interrupted-boggs' (the same object): equal-area, camera `longitude`, with a frame. */
export const definition: ProjectionDefinition = /* @__PURE__ */ defineInterruptedProjection({
  id: 'interrupted-boggs', name: {en: 'Boggs eumorphic (interrupted)', zh: '博格斯等积（分瓣）'}, raw: geoBoggsRaw, lobes, properties: ['equal-area'], bounds: () => bounds,
  // d3's Boggs is equal-area to 2.5e-7 only: its scale is measured at the camera's latitude.
  centreScale: 'measure',
})
/** The frame by which the view culling knows the map, lobe by lobe (`interruptedFrame`); the definition carries it. */
export const interruptedBoggsFrame: ProjectionFrame = definition.frame!
/**
 * Makes 'interrupted-boggs' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('interrupted-boggs')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection interrupted-boggs is already registered' : 'interrupted-boggs')
  registered.set('interrupted-boggs', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
