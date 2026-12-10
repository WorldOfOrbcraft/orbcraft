// Gall–Peters (equal-area cylindrical, 45°) alone: the entry `@dajiaohuang/orbcraft/projections/gall-peters`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'gall-peters' (the same object). */
export const definition = /*#__PURE__*/ define('gall-peters', 'Gall–Peters (equal-area cylindrical, 45°)', '高尔-彼得斯等积圆柱（45°）', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(45), normal)
/** Makes 'gall-peters' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
