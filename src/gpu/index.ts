// GPU layers: the inverse of a projection in GLSL, so that a fragment shader can draw a raster (terrain, a texture of
// the planet) on the map d3 draws its vectors on, pixel for pixel. The inverse of each projection is a module of its
// own (`/gpu/<id>`): this entry writes the shader and its uniforms, and loads an inverse by id on demand.
import type {ProjectionId} from '../core/types'
import type {GlslInverse} from './types'

export type {GlslInverse, GlslInverseAccuracy} from './types'
export {inverseShader, inverseUniforms, type GlslInverseNames, type GlslInverseUniforms} from './shader'

/**
 * The projections with a GLSL inverse (`/gpu/<id>`): the core five, the four azimuthal maps of `/projections` and
 * Mollweide. Only these: an inverse is listed when it has been measured against d3 to the accuracy its module states.
 */
export const glslInverseIds = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth', 'azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic', 'mollweide'] as const
export type GlslInverseId = typeof glslInverseIds[number]

/** Whether a projection has a GLSL inverse here. */
export function hasGlslInverse(id: ProjectionId): id is GlslInverseId {
  return (glslInverseIds as readonly string[]).includes(id)
}

/**
 * The GLSL inverse of a projection, loaded on demand: one chunk of a few hundred bytes for the map asked for. A page
 * that knows its map imports `inverse` from `@dajiaohuang/orbcraft/gpu/<id>` instead. Undefined for a projection
 * without one (`hasGlslInverse`): draw it on the CPU (`invertPoint`).
 */
export async function loadGlslInverse(id: ProjectionId): Promise<GlslInverse | undefined> {
  switch (id) {
    case 'equal-earth': return (await import('./by-id/equal-earth')).inverse
    case 'mercator': return (await import('./by-id/mercator')).inverse
    case 'orthographic': return (await import('./by-id/orthographic')).inverse
    case 'equirectangular': return (await import('./by-id/equirectangular')).inverse
    case 'natural-earth': return (await import('./by-id/natural-earth')).inverse
    case 'azimuthal-equal-area': return (await import('./by-id/azimuthal-equal-area')).inverse
    case 'azimuthal-equidistant': return (await import('./by-id/azimuthal-equidistant')).inverse
    case 'stereographic': return (await import('./by-id/stereographic')).inverse
    case 'gnomonic': return (await import('./by-id/gnomonic')).inverse
    case 'mollweide': return (await import('./by-id/mollweide')).inverse
    default: return undefined
  }
}
