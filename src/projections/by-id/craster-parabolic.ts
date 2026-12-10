// Craster parabolic alone: the entry `@dajiaohuang/orbcraft/projections/craster-parabolic`.
import {geoCraster} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.0699801239, -1.534990062], [3.0699801239, 1.534990062]]
/** The definition `/projections` holds for 'craster-parabolic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'craster-parabolic', name: {en: 'Craster parabolic', zh: '克拉斯特抛物线'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoCraster, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'craster-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
