// Lambert cylindrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'lambert-cylindrical-equal-area' (the same object). */
export const definition = /*#__PURE__*/ define('lambert-cylindrical-equal-area', 'Lambert cylindrical equal-area', '兰伯特等积圆柱', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(0), normal)
/** Makes 'lambert-cylindrical-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
