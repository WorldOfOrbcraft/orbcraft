// Craster parabolic alone: the entry `@dajiaohuang/orbcraft/projections/craster-parabolic`.
import {geoCraster} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'craster-parabolic' (the same object). */
export const definition = /*#__PURE__*/ define('craster-parabolic', 'Craster parabolic', '克拉斯特抛物线', 'pseudocylindrical', ['equal-area'], geoCraster)
/** Makes 'craster-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
