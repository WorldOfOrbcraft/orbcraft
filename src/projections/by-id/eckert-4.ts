// Eckert IV alone: the entry `@dajiaohuang/orbcraft/projections/eckert-4`.
import {geoEckert4} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

// As d3-geo-projection 4.0.0 has it, step for step, so that a map made with it is known by its numbers.
// 2 + π / 2, 2 / √(π (4 + π)) and 2 √(π / (4 + π)), as JavaScript computes them.
const ECKERT4_K = 3.5707963267948966, ECKERT4_X = 0.42223820031577125, ECKERT4_Y = 1.3265004281770023
function eckert4Raw(lambda: number, phi: number): [number, number] {
  const k = ECKERT4_K * Math.sin(phi)
  phi /= 2
  for (let i = 0, delta = Infinity; i < 10 && Math.abs(delta) > 1e-6; i++) {
    const cosPhi = Math.cos(phi)
    phi -= delta = (phi + Math.sin(phi) * (cosPhi + 2) - k) / (2 * cosPhi * (1 + cosPhi))
  }
  return [ECKERT4_X * lambda * (1 + Math.cos(phi)), ECKERT4_Y * Math.sin(phi)]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const eckert4Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: eckert4Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6530008564, -1.3264997374], [2.6530008564, 1.3264997374]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-4' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-4', name: {en: 'Eckert IV', zh: '埃克特 IV'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoEckert4, camera: 'rotate', centreScale: 1, frame: eckert4Frame, bounds: () => bounds,
}
/**
 * Makes 'eckert-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('eckert-4')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection eckert-4 is already registered' : 'eckert-4')
  registered.set('eckert-4', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
