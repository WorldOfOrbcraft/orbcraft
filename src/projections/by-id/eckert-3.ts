// Eckert III alone: the entry `@dajiaohuang/orbcraft/projections/eckert-3`.
import {geoEckert3} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-3' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-3', 'Eckert III', '埃克特 III', 'pseudocylindrical', [], geoEckert3)
/** Makes 'eckert-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
