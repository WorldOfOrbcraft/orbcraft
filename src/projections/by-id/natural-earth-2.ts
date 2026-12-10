// Natural Earth II alone: the entry `@dajiaohuang/orbcraft/projections/natural-earth-2`.
import {geoNaturalEarth2} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'natural-earth-2' (the same object). */
export const definition = /*#__PURE__*/ define('natural-earth-2', 'Natural Earth II', '自然地球 II', 'pseudocylindrical', ['compromise'], geoNaturalEarth2)
/** Makes 'natural-earth-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
