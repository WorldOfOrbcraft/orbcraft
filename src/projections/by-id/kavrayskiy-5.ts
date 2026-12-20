// Kavrayskiy V alone: the entry `@dajiaohuang/orbcraft/projections/kavrayskiy-5`. Since 0.49 (docs/guides/projection-tools.md).
// Snyder's sine series, PROJ kav5 (sts.cpp).
import {geoProjection} from 'd3-geo'
import {sineSeriesRaw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const raw = /* @__PURE__ */ sineSeriesRaw(1.50488, 1.35439)

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const kavrayskiy5Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8274292131, -1.3795472584], [2.8274292131, 1.3795472584]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'kavrayskiy-5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'kavrayskiy-5', name: {en: 'Kavrayskiy V', zh: '卡夫赖斯基 V'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 0.9999999999998617, frame: kavrayskiy5Frame, bounds: () => bounds,
}
/**
 * Makes 'kavrayskiy-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
