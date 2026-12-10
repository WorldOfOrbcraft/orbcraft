// Satellite (vertical perspective, distance 2) alone: the entry `@dajiaohuang/orbcraft/projections/satellite`.
import {geoSatellite} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'satellite' (the same object). */
export const definition = /*#__PURE__*/ define('satellite', 'Satellite (vertical perspective, distance 2)', '卫星（透视，距离 2 倍半径）', 'azimuthal', [], geoSatellite)
/** Makes 'satellite' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
