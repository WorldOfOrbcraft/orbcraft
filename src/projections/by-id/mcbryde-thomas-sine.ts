// McBryde–Thomas sine (No. 1) alone: the entry `@dajiaohuang/orbcraft/projections/mcbryde-thomas-sine`. Since 0.49 (docs/guides/projection-tools.md).
// Snyder's sine series, PROJ mbt_s (sts.cpp).
import {geoProjection} from 'd3-geo'
import {sineSeriesRaw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ sineSeriesRaw(1.48875, 1.36509)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const mcbrydeThomasSineFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8806426301, -1.3592970131], [2.8806426301, 1.3592970131]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'mcbryde-thomas-sine' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mcbryde-thomas-sine', name: {en: 'McBryde–Thomas sine (No. 1)', zh: '麦克布赖德-托马斯正弦（1 号）'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999999999998639, frame: mcbrydeThomasSineFrame, bounds: () => bounds,
}
/**
 * Makes 'mcbryde-thomas-sine' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
