// Gall stereographic alone: the entry `@dajiaohuang/orbcraft/projections/gall-stereographic`.
import {geoCylindricalStereographic} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'gall-stereographic' (the same object). */
export const definition = /*#__PURE__*/ define('gall-stereographic', 'Gall stereographic', '高尔立体圆柱', 'cylindrical', ['compromise'], () => geoCylindricalStereographic().parallel(45), normal)
/** Makes 'gall-stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
