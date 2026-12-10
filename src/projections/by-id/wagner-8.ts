// Wagner VIII alone: the entry `@dajiaohuang/orbcraft/projections/wagner-8`.
import {geoWagner} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'wagner-8' (the same object). */
export const definition = /*#__PURE__*/ define('wagner-8', 'Wagner VIII', '瓦格纳 VIII', 'miscellaneous', [], geoWagner)
/** Makes 'wagner-8' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
