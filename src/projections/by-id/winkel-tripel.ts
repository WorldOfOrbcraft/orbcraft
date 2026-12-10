// Winkel tripel alone: the entry `@dajiaohuang/orbcraft/projections/winkel-tripel`.
import {geoWinkel3} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'
import type {ProjectionFrame} from '../../core/frames'

// As d3-geo-projection 4.0.0 has it (winkel3Raw on aitoffRaw), step for step, so that a map made with it is known by
// its numbers. π and π / 2 as JavaScript computes them.
const PI = 3.141592653589793, HALF_PI = 1.5707963267948966
function winkelTripelRaw(lambda: number, phi: number): [number, number] {
  const cosy = Math.cos(phi), half = lambda / 2, c = cosy * Math.cos(half), a = c > 1 ? 0 : c < -1 ? PI : Math.acos(c), sincia = a ? a / Math.sin(a) : 1
  return [(2 * cosy * Math.sin(half) * sincia + lambda / HALF_PI) / 2, (Math.sin(phi) * sincia + phi) / 2]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const winkelTripelFrame: ProjectionFrame = {shape: 'monotone', raw: winkelTripelRaw}

/** The definition `/projections` holds for 'winkel-tripel' (the same object). */
export const definition = /*#__PURE__*/ define('winkel-tripel', 'Winkel tripel', '温克尔三重', 'miscellaneous', ['compromise'], geoWinkel3, {frame: winkelTripelFrame})
/** Makes 'winkel-tripel' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
