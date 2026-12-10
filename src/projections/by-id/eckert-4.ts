// Eckert IV alone: the entry `@dajiaohuang/orbcraft/projections/eckert-4`.
import {geoEckert4} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-4' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-4', 'Eckert IV', '埃克特 IV', 'pseudocylindrical', ['equal-area'], geoEckert4)
/** Makes 'eckert-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
