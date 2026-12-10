// Patterson alone: the entry `@dajiaohuang/orbcraft/projections/patterson`.
import {geoPatterson} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define, normal} from '../define'

/** The definition `/projections` holds for 'patterson' (the same object). */
export const definition = /*#__PURE__*/ define('patterson', 'Patterson', '帕特森', 'cylindrical', ['compromise'], geoPatterson, normal)
/** Makes 'patterson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
