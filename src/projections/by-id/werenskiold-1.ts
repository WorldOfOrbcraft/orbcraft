// Werenskiold I alone: the entry `@dajiaohuang/orbcraft/projections/werenskiold-1`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ weren (putp4p.cpp): Putniņš P4′ with other constants.
import {geoProjection} from 'd3-geo'
import {putnins4Raw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ putnins4Raw(1, 4.442882938)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const werenskiold1Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963254], [3.1415926536, 1.5707963254]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'werenskiold-1' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'werenskiold-1', name: {en: 'Werenskiold I', zh: '韦伦斯基奥尔 I'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1.14411404074651, frame: werenskiold1Frame, bounds: () => bounds,
}
/**
 * Makes 'werenskiold-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
