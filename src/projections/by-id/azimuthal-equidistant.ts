// Azimuthal equidistant alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equidistant`.
import {azimuthalEquidistant} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'azimuthal-equidistant' (the same object). */
export const definition = /*#__PURE__*/ define('azimuthal-equidistant', 'Azimuthal equidistant', '方位等距', 'azimuthal', ['equidistant'], azimuthalEquidistant)
/** Makes 'azimuthal-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
