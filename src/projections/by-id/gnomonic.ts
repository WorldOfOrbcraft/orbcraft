// Gnomonic alone: the entry `@dajiaohuang/orbcraft/projections/gnomonic`.
import {gnomonic} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'gnomonic' (the same object). */
export const definition = /*#__PURE__*/ define('gnomonic', 'Gnomonic', '心射', 'azimuthal', [], gnomonic)
/** Makes 'gnomonic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
