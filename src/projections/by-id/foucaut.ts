// Foucaut stereographic equivalent alone: the entry `@dajiaohuang/orbcraft/projections/foucaut`.
import {geoFoucaut} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'foucaut' (the same object). */
export const definition = /*#__PURE__*/ define('foucaut', 'Foucaut stereographic equivalent', '富科等积', 'pseudocylindrical', ['equal-area'], geoFoucaut)
/** Makes 'foucaut' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
