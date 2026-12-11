// Winkel tripel alone: the entry `@dajiaohuang/orbcraft/projections/winkel-tripel`.
import {geoWinkel3} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

// As d3-geo-projection 4.0.0 has it (winkel3Raw on aitoffRaw), step for step, so that a map made with it is known by
// its numbers. π and π / 2 as JavaScript computes them.
const PI = 3.141592653589793, HALF_PI = 1.5707963267948966
function winkelTripelRaw(lambda: number, phi: number): [number, number] {
  const cosy = Math.cos(phi), half = lambda / 2, c = cosy * Math.cos(half), a = c > 1 ? 0 : c < -1 ? PI : Math.acos(c), sincia = a ? a / Math.sin(a) : 1
  return [(2 * cosy * Math.sin(half) * sincia + lambda / HALF_PI) / 2, (Math.sin(phi) * sincia + phi) / 2]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const winkelTripelFrame: ProjectionFrame = {shape: 'monotone', raw: winkelTripelRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5707963268, -1.5707963268], [2.5707963268, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'winkel-tripel' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'winkel-tripel', name: {en: 'Winkel tripel', zh: '温克尔三重'}, family: 'miscellaneous', properties: ['compromise'],
  create: geoWinkel3, camera: 'rotate', centreScale: .904604823215, bounds: () => bounds, frame: winkelTripelFrame,
}
/**
 * Makes 'winkel-tripel' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('winkel-tripel')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection winkel-tripel is already registered' : 'winkel-tripel')
  registered.set('winkel-tripel', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
