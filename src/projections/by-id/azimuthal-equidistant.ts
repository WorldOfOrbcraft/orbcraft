// Azimuthal equidistant alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equidistant`.
import {azimuthalEquidistant, azimuthalEquidistantRaw} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const azimuthalEquidistantFrame: ProjectionFrame = {shape: 'azimuthal', raw: azimuthalEquidistantRaw}

/** The definition `/projections` holds for 'azimuthal-equidistant' (the same object). */
export const definition = /*#__PURE__*/ define('azimuthal-equidistant', 'Azimuthal equidistant', '方位等距', 'azimuthal', ['equidistant'], azimuthalEquidistant, {frame: azimuthalEquidistantFrame})
/** Makes 'azimuthal-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
