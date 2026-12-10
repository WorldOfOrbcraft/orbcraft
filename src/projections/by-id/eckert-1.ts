// Eckert I alone: the entry `@dajiaohuang/orbcraft/projections/eckert-1`.
import {geoEckert1} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'eckert-1' (the same object). */
export const definition = /*#__PURE__*/ define('eckert-1', 'Eckert I', '埃克特 I', 'pseudocylindrical', [], geoEckert1)
/** Makes 'eckert-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
