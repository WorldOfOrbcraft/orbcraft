// American polyconic alone: the entry `@dajiaohuang/orbcraft/projections/polyconic`.
import {geoPolyconic} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'polyconic' (the same object). */
export const definition = /*#__PURE__*/ define('polyconic', 'American polyconic', '美国多圆锥', 'polyconic', [], geoPolyconic)
/** Makes 'polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
