// Aitoff alone: the entry `@dajiaohuang/orbcraft/projections/aitoff`.
import {geoAitoff} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'aitoff' (the same object). */
export const definition = /*#__PURE__*/ define('aitoff', 'Aitoff', '艾托夫', 'miscellaneous', [], geoAitoff)
/** Makes 'aitoff' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
