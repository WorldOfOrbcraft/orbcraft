// GPU layers: the inverse of a projection in GLSL, so that a fragment shader can draw a raster (terrain, a texture of
// the planet) on the map d3 draws its vectors on, pixel for pixel. The inverse of each projection is a module of its
// own (`/gpu/<id>`): this entry writes the shader and its uniforms, and loads an inverse by id on demand.
import type {ProjectionId} from '../core/types'
import type {GlslInverse} from './types'

export * from './programGate'
export * from './waterPlane'
export {sampleCubicGrid,cubicGridGLSL} from './cubicGrid'
export {packSurfaceMotion,type SurfaceMotionTarget} from './surfaceMotion'
export {surfaceResponseGLSL,addHotRock,rockAlbedoFactor,HOT_ROCK_KELVIN} from './physicalSurface'
export {bindEclipse,createEclipseField,eclipseGLSL,eclipseUniformNames,eclipseVisibility,
  type DistantSun,type EclipseBody,type EclipseField} from './eclipse'
export {addPointFlux,addPointIrradiance,bindPointLights,createPointLights,pointLayerGLSL,pointLightGLSL,pointLightUniformsGLSL,pointLightUniformNames,POINT_LIGHT_CAPACITY,
  type PointLightField,type PointLightOptions,type PointLightSource} from './pointLights'
export {equilibriumElongation,isViewTide,prolateTide,tidalFrame,tidalMatrices,type DiscTidalFigure,type TidalFigure,type ViewTidalFigure} from './tide'
export {radiativeCooling,BASALT_COOLING,STEFAN_BOLTZMANN,type CoolingCurve,type CoolingFragment,type CoolingMaterial,type CoolingState} from './radiativeCooling'
export {thermalRadiance} from './physicalSurface'
export type {GlslInverse, GlslInverseAccuracy} from './types'
export {inverseShader, inverseUniforms, type GlslInverseNames, type GlslInverseUniforms} from './shader'
export {createGpuMapLayers, coalescePixelRects, type GpuMapLayer, type GpuMapLayers, type GpuMapLayersFallback, type GpuMapLayersOptions, type GpuMapLayersStats, type GpuMapLayersStatus, type GpuRaster, type GpuRasterSource, type PixelRect} from './layers'

/**
 * The projections with a GLSL inverse (`/gpu/<id>`): the core five, the four azimuthal maps of `/projections` and
 * Mollweide, and since 0.18.0 seven world maps the camera turns (sinusoidal, Wagner VI, Kavrayskiy VII, Eckert IV and
 * VI, Natural Earth II, Hammer). Only these: an inverse is listed when it has been measured against d3 to the accuracy
 * its module states.
 */
// The one catalogue: tests/unit/gpu-catalog-0230.spec.ts holds it equal to the files of `./by-id`, and the loader below
// derives each chunk from the id (the build expands the pattern into one lazy chunk per file).
export const glslInverseIds = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth', 'azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic', 'mollweide', 'sinusoidal', 'wagner-6', 'kavrayskiy-7', 'eckert-4', 'eckert-6', 'natural-earth-2', 'hammer'] as const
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
  return hasGlslInverse(id) ? ((await import(`./by-id/${id}.ts`)) as {inverse: GlslInverse}).inverse : undefined
}
