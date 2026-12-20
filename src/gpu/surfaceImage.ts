import {globeSampler} from './globeSampler'

/**
 * An already decoded whole-globe image for globe materials (docs/surface-image.md).
 * Equirectangular, 2:1: pixel centres run from the west edge (−180°) to the east edge (+180°), east-positive,
 * and the first row is the north edge (+90°), the last the south edge (−90°). Planet-local axes as
 * `unitPosition`: X east (lon 90°), Y north, Z the prime meridian.
 */
export type SurfaceImageSource = HTMLImageElement | HTMLCanvasElement | ImageBitmap

/** Pixel size of a decoded source; 0 × 0 for an image that has not decoded or a closed ImageBitmap. */
export function surfaceImageSize(image: SurfaceImageSource): [number, number] {
  const element = image as Partial<HTMLImageElement>
  if (typeof element.naturalWidth === 'number') return [element.naturalWidth, element.naturalHeight ?? 0]
  return [image.width, image.height]
}

/** Throws unless the source is decoded and exactly twice as wide as it is high. */
export function checkSurfaceImage(image: SurfaceImageSource): [number, number] {
  const [width, height] = surfaceImageSize(image)
  if (!(width > 0 && height > 0)) throw Error('A surface image must be decoded and not closed (width and height above 0)')
  if (width !== 2 * height) throw Error(`A surface image must be equirectangular 2:1, got ${width} × ${height}`)
  return [width, height]
}

/** Most anisotropic filtering the surface image asks for (fewer where the device offers fewer). */
export {SURFACE_IMAGE_ANISOTROPY} from './globeSampler'

/**
 * GLSL (WebGL 2) for the fragment shader: `surfaceImageSample(n)` is the linear RGBA of the image under the unit
 * planet-local direction `n`. Longitude derivatives are taken from whichever of two coordinates is continuous
 * there (cut at the antimeridian or at the prime meridian), so the antimeridian does not select the smallest mip.
 * Toward the poles a pixel spans ever more longitude; its longitude footprint is capped at
 * SURFACE_IMAGE_ANISOTROPY times its latitude footprint (in texels), so the mip level follows latitude there
 * (beyond about ±82.8° on a 2:1 image) instead of blurring the polar rows into the rest of the globe.
 * Call it only in uniform control flow.
 */
export const surfaceImageGLSL = /* @__PURE__ */ globeSampler('surfaceImage')
