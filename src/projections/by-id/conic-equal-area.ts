// Albers equal-area conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-equal-area`.
import {geoConicEqualArea} from 'd3-geo'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'conic-equal-area' (the same object). */
export const definition = /*#__PURE__*/ define('conic-equal-area', 'Albers equal-area conic', '阿尔伯斯等积圆锥', 'conic', ['equal-area'], geoConicEqualArea, normal)
/** Makes 'conic-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
