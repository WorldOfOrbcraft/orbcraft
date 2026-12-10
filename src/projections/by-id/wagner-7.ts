// Wagner VII alone: the entry `@dajiaohuang/orbcraft/projections/wagner-7`.
import {geoWagner7} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'wagner-7' (the same object). */
export const definition = /*#__PURE__*/ define('wagner-7', 'Wagner VII', '瓦格纳 VII', 'miscellaneous', ['equal-area'], geoWagner7)
/** Makes 'wagner-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
