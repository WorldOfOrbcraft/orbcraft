// Sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/sinusoidal`.
import {geoSinusoidal} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'sinusoidal' (the same object). */
export const definition = /*#__PURE__*/ define('sinusoidal', 'Sinusoidal', '正弦', 'pseudocylindrical', ['equal-area'], geoSinusoidal)
/** Makes 'sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
