// Gnomonic alone: the entry `@dajiaohuang/orbcraft/projections/gnomonic`.
import {gnomonic, gnomonicRaw} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'
import type {ProjectionFrame} from '../../core/frames'

/**
 * The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. Known only under
 * a clip circle narrower than a quarter turn: beyond it s is not positive.
 */
export const gnomonicFrame: ProjectionFrame = {shape: 'azimuthal', raw: gnomonicRaw}

/** The definition `/projections` holds for 'gnomonic' (the same object). */
export const definition = /*#__PURE__*/ define('gnomonic', 'Gnomonic', '心射', 'azimuthal', [], gnomonic, {frame: gnomonicFrame})
/** Makes 'gnomonic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
