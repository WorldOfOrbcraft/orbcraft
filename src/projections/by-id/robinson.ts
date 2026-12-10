// Robinson alone: the entry `@dajiaohuang/orbcraft/projections/robinson`.
import {geoRobinson} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'robinson' (the same object). */
export const definition = /*#__PURE__*/ define('robinson', 'Robinson', '罗宾森', 'pseudocylindrical', ['compromise'], geoRobinson)
/** Makes 'robinson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
