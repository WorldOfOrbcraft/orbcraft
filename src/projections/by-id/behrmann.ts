// Behrmann (equal-area cylindrical, 30°) alone: the entry `@dajiaohuang/orbcraft/projections/behrmann`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'behrmann' (the same object). */
export const definition = /*#__PURE__*/ define('behrmann', 'Behrmann (equal-area cylindrical, 30°)', '贝尔曼等积圆柱（30°）', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(30), normal)
/** Makes 'behrmann' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
