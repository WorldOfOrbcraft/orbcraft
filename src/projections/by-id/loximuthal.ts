// Loximuthal alone: the entry `@dajiaohuang/orbcraft/projections/loximuthal`.
import {geoLoximuthal} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'loximuthal' (the same object). */
export const definition = /*#__PURE__*/ define('loximuthal', 'Loximuthal', '等斜航向', 'pseudocylindrical', [], geoLoximuthal)
/** Makes 'loximuthal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
