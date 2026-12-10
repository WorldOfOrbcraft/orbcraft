// Boggs eumorphic alone: the entry `@dajiaohuang/orbcraft/projections/boggs-eumorphic`.
import {geoBoggs} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'boggs-eumorphic' (the same object). */
export const definition = /*#__PURE__*/ define('boggs-eumorphic', 'Boggs eumorphic', '博格斯等积', 'pseudocylindrical', ['equal-area'], geoBoggs)
/** Makes 'boggs-eumorphic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
