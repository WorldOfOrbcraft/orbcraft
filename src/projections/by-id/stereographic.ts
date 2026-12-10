// Stereographic alone: the entry `@dajiaohuang/orbcraft/projections/stereographic`.
import {stereographic} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'stereographic' (the same object). */
export const definition = /*#__PURE__*/ define('stereographic', 'Stereographic', '球面投影（立体）', 'azimuthal', ['conformal'], stereographic)
/** Makes 'stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
