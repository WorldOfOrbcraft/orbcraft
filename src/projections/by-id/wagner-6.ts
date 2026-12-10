// Wagner VI alone: the entry `@dajiaohuang/orbcraft/projections/wagner-6`.
import {geoWagner6} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'wagner-6' (the same object). */
export const definition = /*#__PURE__*/ define('wagner-6', 'Wagner VI', '瓦格纳 VI', 'pseudocylindrical', [], geoWagner6)
/** Makes 'wagner-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
