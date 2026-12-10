// Eckert V alone: the entry `@dajiaohuang/orbcraft/projections/eckert-5`.
import {geoEckert5} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-5' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-5', 'Eckert V', '埃克特 V', 'pseudocylindrical', [], geoEckert5)
/** Makes 'eckert-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
