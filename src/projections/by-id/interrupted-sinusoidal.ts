// Sinusoidal (interrupted) alone: the entry `@dajiaohuang/orbcraft/projections/interrupted-sinusoidal`.
// d3-geo-projection's lobes, cut at their seams (`defineInterruptedProjection`). Since 0.18.0 (docs/proj-0180.md).
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {defineInterruptedProjection, type Lobes} from '../lobes'
import {sinusoidalRaw} from '../raws'

/** The lobes, as d3-geo-projection 4.0 has them (degrees: west, centre and pole, east of each). */
const lobes: Lobes = [[[[-180, 0], [-110, 90], [-40, 0]], [[-40, 0], [0, 90], [40, 0]], [[40, 0], [110, 90], [180, 0]]], [[[-180, 0], [-110, -90], [-40, 0]], [[-40, 0], [0, -90], [40, 0]], [[40, 0], [110, -90], [180, 0]]]]
// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
/** The definition `/projections` holds for 'interrupted-sinusoidal' (the same object): equal-area, camera `longitude`, with a frame. */
export const definition: ProjectionDefinition = /* @__PURE__ */ defineInterruptedProjection({
  id: 'interrupted-sinusoidal', name: {en: 'Sinusoidal (interrupted)', zh: '正弦（分瓣）'}, raw: /* @__PURE__ */ sinusoidalRaw(), lobes, properties: ['equal-area'], bounds: () => bounds,
})
/** The frame by which the view culling knows the map, lobe by lobe (`interruptedFrame`); the definition carries it. */
export const interruptedSinusoidalFrame: ProjectionFrame = definition.frame!
/**
 * Makes 'interrupted-sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('interrupted-sinusoidal')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection interrupted-sinusoidal is already registered' : 'interrupted-sinusoidal')
  registered.set('interrupted-sinusoidal', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
