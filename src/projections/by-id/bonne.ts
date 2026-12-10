// Bonne (standard parallel 45°) alone: the entry `@dajiaohuang/orbcraft/projections/bonne`.
import {geoBonne} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'bonne' (the same object). */
export const definition = /*#__PURE__*/ define('bonne', 'Bonne (standard parallel 45°)', '彭纳（标准纬线 45°）', 'pseudoconic', ['equal-area'], geoBonne)
/** Makes 'bonne' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
