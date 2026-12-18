// Baker dinomic alone: the entry `@dajiaohuang/orbcraft/projections/baker`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoBaker, geoBakerRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own; the definition carries it. */
export const bakerFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoBakerRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.2214414691], [3.1415926536, 2.2214414691]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'baker' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'baker', name: {en: 'Baker dinomic', zh: '贝克双模'}, family: 'pseudocylindrical', properties: [],
  create: geoBaker, camera: 'rotate', centreScale: 1.000000000004804, frame: bakerFrame, bounds: () => bounds,
}
/**
 * Makes 'baker' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
