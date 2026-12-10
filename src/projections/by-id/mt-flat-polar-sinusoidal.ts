// McBryde–Thomas flat-polar sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-sinusoidal`.
import {geoMtFlatPolarSinusoidal} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'mt-flat-polar-sinusoidal' (the same object). */
export const definition = /*#__PURE__*/ define('mt-flat-polar-sinusoidal', 'McBryde–Thomas flat-polar sinusoidal', '麦克布赖德-托马斯平极正弦', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarSinusoidal)
/** Makes 'mt-flat-polar-sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
