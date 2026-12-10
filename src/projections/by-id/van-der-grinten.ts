// Van der Grinten alone: the entry `@dajiaohuang/orbcraft/projections/van-der-grinten`.
import {geoVanDerGrinten} from 'd3-geo-projection'
import {registerProjection} from '../../core/projection'
import {define} from '../define'

/** The definition `/projections` holds for 'van-der-grinten' (the same object). */
export const definition = /*#__PURE__*/ define('van-der-grinten', 'Van der Grinten', '范德格林滕', 'polyconic', [], geoVanDerGrinten)
/** Makes 'van-der-grinten' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
