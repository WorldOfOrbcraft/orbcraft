// Sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/sinusoidal`.
import {geoSinusoidal} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'
import type {ProjectionFrame} from '../../core/frames'

function sinusoidalRaw(lambda: number, phi: number): [number, number] {
  return [lambda * Math.cos(phi), phi]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const sinusoidalFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: sinusoidalRaw}

/** The definition `/projections` holds for 'sinusoidal' (the same object). */
export const definition = /*#__PURE__*/ define('sinusoidal', 'Sinusoidal', '正弦', 'pseudocylindrical', ['equal-area'], geoSinusoidal, {frame: sinusoidalFrame})
/** Makes 'sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
