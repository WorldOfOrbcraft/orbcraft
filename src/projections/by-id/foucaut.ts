// Foucaut stereographic equivalent alone: the entry `@dajiaohuang/orbcraft/projections/foucaut`.
import {geoProjection} from 'd3-geo'
import {foucautRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ foucautRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const foucautFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.5449077019, -1.772453851], [3.5449077019, 1.772453851]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'foucaut' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'foucaut', name: {en: 'Foucaut stereographic equivalent', zh: '富科等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw).scale(135.264), camera: 'rotate', centreScale: 1, frame: foucautFrame, bounds: () => bounds,
}
/**
 * Makes 'foucaut' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
