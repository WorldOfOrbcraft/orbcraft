// Eckert VI alone: the entry `@dajiaohuang/orbcraft/projections/eckert-6`.
import {geoEckert6} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-6' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-6', 'Eckert VI', '埃克特 VI', 'pseudocylindrical', ['equal-area'], geoEckert6)
/** Makes 'eckert-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
