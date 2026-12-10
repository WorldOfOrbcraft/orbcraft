// Mollweide alone: the entry `@dajiaohuang/orbcraft/projections/mollweide`.
import {geoMollweide} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'mollweide' (the same object). */
export const definition = /*#__PURE__*/ define('mollweide', 'Mollweide', '摩尔威德', 'pseudocylindrical', ['equal-area'], geoMollweide)
/** Makes 'mollweide' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
