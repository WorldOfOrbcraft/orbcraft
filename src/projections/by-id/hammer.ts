// Hammer alone: the entry `@dajiaohuang/orbcraft/projections/hammer`.
import {geoHammer} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'hammer' (the same object). */
export const definition = /*#__PURE__*/ define('hammer', 'Hammer', '哈默', 'miscellaneous', ['equal-area'], geoHammer)
/** Makes 'hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
