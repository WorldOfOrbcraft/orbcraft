// Lambert conformal conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-conformal`.
import {geoConicConformal} from 'd3-geo'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'conic-conformal' (the same object). */
export const definition = /*#__PURE__*/ define('conic-conformal', 'Lambert conformal conic', '兰伯特等角圆锥', 'conic', ['conformal'], geoConicConformal, {camera: 'longitude', latitudeRange: [-60, 85]})
/** Makes 'conic-conformal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
