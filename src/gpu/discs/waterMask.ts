// Explicit static water coverage for an observed surface image (docs/disc-water-mask.md). When a disc carries one, the
// GPU and Canvas materials read open water from it instead of guessing it from the image colour. Colour, alpha,
// brightness, ice and every disc without a mask are unchanged.
import {surfaceImageSize, type SurfaceImageSource} from '../surfaceImage'

/**
 * Open-water coverage registered exactly like the `surfaceImage` it accompanies: equirectangular 2:1, first row the
 * north edge, pixel centres from −180° east-positive. 0 is no water (land, grounded or floating ice cover), 255 is
 * open water; intermediate values are fractional coverage. Static and immutable: replace its identity to update.
 */
export interface DiscWaterMask {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

export function isDiscWaterMask(value: unknown): value is DiscWaterMask {
  return typeof value === 'object' && value !== null && (value as {data?: unknown}).data instanceof Uint8Array &&
    !('slopes' in value)
}

/** Throws unless the mask is 2:1 with one byte per pixel. Returns its size. */
export function checkDiscWaterMask(mask: DiscWaterMask): [number, number] {
  const {width, height, data} = mask
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || height < 1 || width !== 2 * height)
    throw RangeError(`A water mask must be equirectangular 2:1, got ${width} × ${height}`)
  if (!(data instanceof Uint8Array) || data.length !== width * height)
    throw RangeError('A water mask needs one byte per pixel')
  return [width, height]
}

/** A mask applies only to the image with exactly its pixel size, so a host cannot pair levels by accident. */
export function waterMaskFits(mask: DiscWaterMask, image: SurfaceImageSource) {
  const [width, height] = checkDiscWaterMask(mask)
  const [w, h] = surfaceImageSize(image)
  return w === width && h === height
}

export interface DiscWaterMaskInput {
  readonly width: number
  readonly height: number
  /** Nonzero where the source classifies open water (for example an Earth painter's connected ocean). */
  readonly water: ArrayLike<number>
  /** Optional ice thickness in metres. Cells at or above `minIce` are ice cover, never open water. */
  readonly ice?: ArrayLike<number>
  /** Default 1 m, the threshold the epoch painter uses for its own ocean. */
  readonly minIce?: number
}

/**
 * Builds a display mask from a classification without modifying it. One byte per pixel; the only allocation is
 * the result. `covered` counts water cells removed because ice lies on them (zero for the Orbcraft painter, whose
 * ocean already excludes ice cover).
 */
export function createDiscWaterMask({width, height, water, ice, minIce = 1}: DiscWaterMaskInput) {
  const count = width * height
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || height < 1 || width !== 2 * height ||
      water.length !== count || (ice && ice.length !== count) || !(minIce > 0))
    throw RangeError('Invalid water mask input')
  const data = new Uint8Array(count)
  let open = 0, covered = 0
  for (let i = 0; i < count; i++) {
    if (!water[i]) continue
    if (ice && ice[i] >= minIce) {covered++; continue}
    data[i] = 255
    open++
  }
  return {mask: {width, height, data} as DiscWaterMask, open, covered}
}

/**
 * Sampler for the mask program variant. Uses the globe footprint of `surfaceImageGLSL` (emitted before it), so the
 * mask filters and mips with the colour image and holds across the antimeridian and the poles.
 */
export const waterMaskGLSL = `
uniform sampler2D surfaceWater;
float surfaceWaterSample(vec3 n){
#ifdef OC_GLOBE_EXPLICIT
  vec3 ex=ocGlobeDx,ey=ocGlobeDy;
#else
  vec3 ex=dFdx(n),ey=dFdy(n);
#endif
  vec2 gx,gy;
  vec2 uv=ocGlobeGrad(n,ex,ey,vec2(textureSize(surfaceWater,0)),gx,gy);
  return textureGrad(surfaceWater,uv,gx,gy).r;
}`
