// Equidistant conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-equidistant`.
import {geoConicEquidistant} from 'd3-geo'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'conic-equidistant' (the same object). */
export const definition = /*#__PURE__*/ define('conic-equidistant', 'Equidistant conic', '等距圆锥', 'conic', ['equidistant'], geoConicEquidistant, normal)
/** Makes 'conic-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
