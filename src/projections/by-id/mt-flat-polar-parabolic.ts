// McBryde–Thomas flat-polar parabolic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-parabolic`.
import {geoMtFlatPolarParabolic} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'mt-flat-polar-parabolic' (the same object). */
export const definition = /*#__PURE__*/ define('mt-flat-polar-parabolic', 'McBryde–Thomas flat-polar parabolic', '麦克布赖德-托马斯平极抛物线', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarParabolic)
/** Makes 'mt-flat-polar-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
