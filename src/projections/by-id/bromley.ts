// Bromley alone: the entry `@dajiaohuang/orbcraft/projections/bromley`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoBromley, geoBromleyRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own; the definition carries it. */
export const bromleyFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoBromleyRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.2732395448], [3.1415926536, 1.2732395448]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'bromley' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'bromley', name: {en: 'Bromley', zh: '布罗姆利'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoBromley, camera: 'rotate', centreScale: 1, frame: bromleyFrame, bounds: () => bounds,
}
/**
 * Makes 'bromley' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('bromley')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection bromley is already registered' : 'bromley')
  registered.set('bromley', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
