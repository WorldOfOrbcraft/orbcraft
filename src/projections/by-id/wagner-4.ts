// Wagner IV alone: the entry `@dajiaohuang/orbcraft/projections/wagner-4`.
import {geoWagner4} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'wagner-4' (the same object). */
export const definition = /*#__PURE__*/ define('wagner-4', 'Wagner IV', '瓦格纳 IV', 'pseudocylindrical', ['equal-area'], geoWagner4)
/** Makes 'wagner-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
