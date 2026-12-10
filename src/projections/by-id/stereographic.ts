// Stereographic alone: the entry `@dajiaohuang/orbcraft/projections/stereographic`.
import {stereographic, stereographicRaw} from '../azimuthal'
import {registerProjection} from '../../core/projection'
import {define} from '../define'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const stereographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: stereographicRaw}

/** The definition `/projections` holds for 'stereographic' (the same object). */
export const definition = /*#__PURE__*/ define('stereographic', 'Stereographic', '球面投影（立体）', 'azimuthal', ['conformal'], stereographic, {frame: stereographicFrame})
/** Makes 'stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
