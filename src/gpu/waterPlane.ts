import {smooth} from './interpolation'
import {FORCE_SURFACE as S} from './waterResponse'
export {FORCE_SURFACE, SLOPE_SCALE as WATER_SLOPE_SCALE, packWaterPlane, waterTilt, foamCoverage} from './waterResponse'

/** Optical weight of newly flooded land above a finer DEM, matching ocFloodCover.
 * Pass the absolute level from packWaterPlane(...,'level') minus local ground.
 * The solver's signed shore mask still determines which cells can change. */
export function floodCover(depthM:number) {
  return smooth(0,S.turbidDepthM,depthM)
}

/** Dimensionless free-surface slope (east, north) to a bounded display tilt.
 * Specular reflection and the breaking criterion should use the actual slope. */
function makeWaterPlaneGLSL(): string {return `
float ocFloodCover(float depthM) { return smoothstep(0., ${S.turbidDepthM}, depthM); }
vec2 ocWaterTilt(vec2 slope) {
  float m = length(slope);
  if (!(m > 0.)) return vec2(0.);
  float t = ${S.tilt} * min(1., log(1. + m / ${S.slopeFloor}) / ${Math.log1p(S.slopeCeiling / S.slopeFloor)});
  return slope * (t / m);
}
`}
export const waterPlaneGLSL: string = /* @__PURE__ */ makeWaterPlaneGLSL()
