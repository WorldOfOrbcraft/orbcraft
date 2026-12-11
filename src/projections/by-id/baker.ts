// Baker dinomic alone: the entry `@dajiaohuang/orbcraft/projections/baker`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoBaker, geoBakerRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own; the definition carries it. */
export const bakerFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoBakerRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.2214414691], [3.1415926536, 2.2214414691]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'baker' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'baker', name: {en: 'Baker dinomic', zh: '贝克双模'}, family: 'pseudocylindrical', properties: [],
  create: geoBaker, camera: 'rotate', centreScale: 1.000000000004804, frame: bakerFrame, bounds: () => bounds,
}
/**
 * Makes 'baker' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('baker')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection baker is already registered' : 'baker')
  registered.set('baker', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
