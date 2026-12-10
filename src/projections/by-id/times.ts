// Times alone: the entry `@dajiaohuang/orbcraft/projections/times`.
import {geoTimes} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'times' (the same object). */
export const definition = /*#__PURE__*/ define('times', 'Times', '泰晤士', 'pseudocylindrical', [], geoTimes)
/** Makes 'times' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
