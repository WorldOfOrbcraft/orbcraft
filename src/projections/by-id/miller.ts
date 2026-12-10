// Miller cylindrical alone: the entry `@dajiaohuang/orbcraft/projections/miller`.
import {geoMiller} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'miller' (the same object). */
export const definition = /*#__PURE__*/ define('miller', 'Miller cylindrical', '米勒圆柱', 'cylindrical', ['compromise'], geoMiller, normal)
/** Makes 'miller' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
