// McBryde–Thomas flat-polar quartic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-quartic`.
import {geoMtFlatPolarQuartic} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'mt-flat-polar-quartic' (the same object). */
export const definition = /*#__PURE__*/ define('mt-flat-polar-quartic', 'McBryde–Thomas flat-polar quartic', '麦克布赖德-托马斯平极四次', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarQuartic)
/** Makes 'mt-flat-polar-quartic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
