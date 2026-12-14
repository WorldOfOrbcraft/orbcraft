/** One hillshade contract for every backend: this module (TypeScript, used by
 * `detailPixels`), `hillshade` in native/compute/kernels.rs (Canvas terrain) and
 * the hillshade uniforms of src/three/material.ts (GLSL).
 *
 *   shade = clamp((up − east·slopeEast − north·slopeNorth) / √(1 + slopeEast² + slopeNorth²), min, max)
 *
 * Slopes are rise over run in metres (east- and north-positive), already scaled
 * by the vertical exaggeration; the light vector need not be normalised, its
 * length sets the contrast. The shade multiplies sRGB colour bytes. */
export interface HillshadeStyle {
  /** Toward the light: east, north, up. */
  light: readonly [number, number, number]
  /** Lower and upper bound of the shade factor. */
  clamp: readonly [number, number]
  /** 'gradient' (default) uses both slopes; 'east-west' is the Canvas behaviour before 0.23. */
  slope?: 'gradient' | 'east-west'
}

/** Canvas and Three terrain default. */
export const RELIEF_HILLSHADE: Readonly<HillshadeStyle> = {light: [1, 0, 1], clamp: [.5, 1.25]}
/** `detailPixels` default (from homo): light from the north-east, softer bounds. */
export const DETAIL_HILLSHADE: Readonly<HillshadeStyle> = {light: [1.5, 1.5, 1], clamp: [.55, 1.2]}

/** A light vector from a compass azimuth (degrees clockwise from north) and an
 * altitude above the horizon; `intensity` scales the contrast. */
export function hillshadeLight(azimuthDeg: number, altitudeDeg: number, intensity = 1): [number, number, number] {
  const az = azimuthDeg * Math.PI / 180, alt = altitudeDeg * Math.PI / 180, horizontal = Math.cos(alt) * intensity
  return [Math.sin(az) * horizontal, Math.cos(az) * horizontal, Math.sin(alt) * intensity]
}

export function hillshadeFactor(slopeEast: number, slopeNorth: number, style: Readonly<HillshadeStyle>): number {
  return hillshadeShade(slopeEast, slopeNorth, style.light[0], style.light[1], style.light[2], style.clamp[0], style.clamp[1])
}

/** `hillshadeFactor` with the style unpacked, for per-pixel loops. */
export function hillshadeShade(slopeEast: number, slopeNorth: number, east: number, north: number, up: number, min: number, max: number): number {
  const shade = (up - east * slopeEast - north * slopeNorth) / Math.sqrt(1 + slopeEast * slopeEast + slopeNorth * slopeNorth)
  return Math.min(max, Math.max(min, shade))
}

/** `[east, north, up, min, max, gradient]`: the layout of the WASM and GLSL backends. */
export function packHillshade(style: Readonly<HillshadeStyle>, out: {[index: number]: number} = new Float64Array(6)) {
  out[0] = style.light[0]; out[1] = style.light[1]; out[2] = style.light[2]
  out[3] = style.clamp[0]; out[4] = style.clamp[1]; out[5] = style.slope === 'east-west' ? 0 : 1
  return out
}
