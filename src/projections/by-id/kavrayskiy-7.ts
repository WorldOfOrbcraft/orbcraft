// Kavrayskiy VII alone: the entry `@dajiaohuang/orbcraft/projections/kavrayskiy-7`.
import {geoKavrayskiy7} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'kavrayskiy-7' (the same object). */
export const definition = /*#__PURE__*/ define('kavrayskiy-7', 'Kavrayskiy VII', '卡夫赖斯基 VII', 'pseudocylindrical', [], geoKavrayskiy7)
/** Makes 'kavrayskiy-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
