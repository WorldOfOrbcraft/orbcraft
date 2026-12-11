// Mollweide alone: the entry `@dajiaohuang/orbcraft/projections/mollweide`.
import {geoMollweide} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

// As d3-geo-projection 4.0.0 has it, step for step, so that a map made with it is known by its numbers.
// √2 / (π / 2) and √2, as JavaScript computes them.
const MOLLWEIDE_X = 0.9003163161571062, SQRT2 = 1.4142135623730951, PI = 3.141592653589793
function mollweideRaw(lambda: number, phi: number): [number, number] {
  const p = PI * Math.sin(phi)
  let i = 30, delta
  do phi -= delta = (phi + Math.sin(phi) - p) / (1 + Math.cos(phi))
  while (Math.abs(delta) > 1e-6 && --i > 0)
  phi /= 2
  return [MOLLWEIDE_X * lambda * Math.cos(phi), SQRT2 * Math.sin(phi)]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const mollweideFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: mollweideRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'mollweide' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mollweide', name: {en: 'Mollweide', zh: '摩尔威德'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoMollweide, camera: 'rotate', centreScale: 1, frame: mollweideFrame, bounds: () => bounds,
}
/**
 * Makes 'mollweide' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('mollweide')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection mollweide is already registered' : 'mollweide')
  registered.set('mollweide', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
