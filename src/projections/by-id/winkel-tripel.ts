// Winkel tripel alone: the entry `@dajiaohuang/orbcraft/projections/winkel-tripel`.
import {geoWinkel3} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'winkel-tripel' (the same object). */
export const definition = /*#__PURE__*/ define('winkel-tripel', 'Winkel tripel', '温克尔三重', 'miscellaneous', ['compromise'], geoWinkel3)
/** Makes 'winkel-tripel' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
