// Lambert azimuthal equal-area alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equal-area`.
import {azimuthalEqualArea} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'azimuthal-equal-area' (the same object). */
export const definition = /*#__PURE__*/ define('azimuthal-equal-area', 'Lambert azimuthal equal-area', '兰伯特方位等积', 'azimuthal', ['equal-area'], azimuthalEqualArea)
/** Makes 'azimuthal-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
