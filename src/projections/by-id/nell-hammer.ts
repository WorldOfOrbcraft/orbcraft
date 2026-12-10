// Nell–Hammer alone: the entry `@dajiaohuang/orbcraft/projections/nell-hammer`.
import {geoNellHammer} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'nell-hammer' (the same object). */
export const definition = /*#__PURE__*/ define('nell-hammer', 'Nell–Hammer', '内尔-哈默', 'pseudocylindrical', ['equal-area'], geoNellHammer)
/** Makes 'nell-hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
