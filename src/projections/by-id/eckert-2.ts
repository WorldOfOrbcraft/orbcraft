// Eckert II alone: the entry `@dajiaohuang/orbcraft/projections/eckert-2`.
import {geoEckert2} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-2' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-2', 'Eckert II', '埃克特 II', 'pseudocylindrical', ['equal-area'], geoEckert2)
/** Makes 'eckert-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
