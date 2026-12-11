// Bonne (standard parallel 45°) alone: the entry `@dajiaohuang/orbcraft/projections/bonne`.
import {geoBonne} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.1354346034, -2.4834477608], [2.1354346034, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'bonne' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'bonne', name: {en: 'Bonne (standard parallel 45°)', zh: '彭纳（标准纬线 45°）'}, family: 'pseudoconic', properties: ['equal-area'],
  create: geoBonne, camera: 'rotate', centreScale: 1.000000000005, bounds: () => bounds,
}
/**
 * Makes 'bonne' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('bonne')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection bonne is already registered' : 'bonne')
  registered.set('bonne', definition)
  forgetRange()
}
