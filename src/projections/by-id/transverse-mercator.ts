// Transverse Mercator alone: the entry `@dajiaohuang/orbcraft/projections/transverse-mercator`.
import {geoTransverseMercator} from 'd3-geo'
import {registerProjection} from '../../core/projection'
import {define, PI} from '../define'

/** The definition `/projections` holds for 'transverse-mercator' (the same object). */
export const definition = /*#__PURE__*/ define('transverse-mercator', 'Transverse Mercator', '横轴墨卡托', 'cylindrical', ['conformal'], geoTransverseMercator, {window: [[-PI, -PI], [PI, PI]]})
/** Makes 'transverse-mercator' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
