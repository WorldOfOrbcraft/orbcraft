// From a pixel of a map to the point of the sphere it shows, in a fragment shader: the GLSL of one projection's inverse
// (`/gpu/<id>`) wrapped in the steps createProjection takes (translate, scale, centre, rotation), and the uniforms that
// put a camera on it. No d3 and no projection code: a page that draws its map as d3 does keeps that in its own bundle.
import {DEFAULT_ZOOM_LIMITS, type Camera, type Viewport} from '../core/types'
import type {GlslInverse} from './types'

/** The uniforms of the functions `inverseShader` writes, for a camera and a viewport (in CSS pixels). */
export interface GlslInverseUniforms {
  /** The centre of the viewport in CSS pixels and the size of a CSS pixel in units of the projection: `vec3`. */
  screen: [number, number, number]
  /** The point of the plane at the centre of the viewport, at scale 1: `vec2`; [0, 0] but for Mercator. */
  origin: [number, number]
  /** From the frame of the projection to the body-fixed frame, column by column, for `uniformMatrix3fv`: `mat3`. */
  rotation: [number, number, number, number, number, number, number, number, number]
}

// 85.0511287798066°, as MERCATOR_LATITUDE_LIMIT, in radians: the latitude whose Mercator y is π.
const MERCATOR_LIMIT = 1.4844222297453324, QUARTER_PI = 0.7853981633974483, RAD = 0.017453292519943295

/**
 * The uniforms that place `camera` on the map of `inverse` in `viewport`, as `createProjection(id, camera, viewport)`
 * places it: 256 · 2^zoom pixels to the width of the world, the camera point at the centre of the viewport (Mercator:
 * its longitude turned to the centre and its latitude moved there along the meridian, the latitude held within the
 * band of ±85.0511°, and the zoom within 0 … 14, `DEFAULT_ZOOM_LIMITS`, as createProjection holds it whatever the
 * site's limits). Computed in doubles, so that the rotation the shader reads is accurate to the 24 bits of a float.
 */
export function inverseUniforms(inverse: GlslInverse, camera: Camera, viewport: Viewport): GlslInverseUniforms {
  const along = inverse.camera === 'longitude', zoom = Math.max(DEFAULT_ZOOM_LIMITS.min, Math.min(DEFAULT_ZOOM_LIMITS.max, camera.zoom))
  const lambda = camera.longitude * RAD
  const phi = along ? 0 : camera.latitude * RAD
  // Mercator alone keeps its normal aspect, and its centre is the raw y of the camera's latitude.
  const latitude = Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, camera.latitude * RAD))
  const origin: [number, number] = along ? [0, Math.log(Math.tan(QUARTER_PI + latitude / 2))] : [0, 0]
  const cl = Math.cos(lambda), sl = Math.sin(lambda), cp = Math.cos(phi), sp = Math.sin(phi)
  // The inverse of d3's rotate([-λ, -φ, 0]): about y by φ, then about z by λ.
  return {
    screen: [viewport.width / 2, viewport.height / 2, inverse.unitWidth / (256 * 2 ** zoom)],
    origin,
    rotation: [cl * cp, sl * cp, sp, -sl, cl, 0, -cl * sp, -sl * sp, cp],
  }
}

/** The names `inverseShader` gives its functions. */
export interface GlslInverseNames {
  /** The function from a pixel to longitude and latitude in degrees. Default `orbcraftInverse`. */
  name?: string
}

/**
 * GLSL (ES 1.00 and 3.00, WebGL 1 and 2) of three functions for the projection of `inverse`, named after `name`
 * (default `orbcraftInverse`):
 *
 * - `bool <name>Raw(vec2 p, out vec3 v)`: the projection's own inverse (`GlslInverse.glsl`);
 * - `bool <name>Direction(vec2 pixel, vec3 screen, vec2 origin, mat3 rotation, out vec3 direction)`: from a pixel of
 *   the viewport (CSS pixels from its top left, y down, as createProjection's pixels) to the unit vector of the
 *   point it shows in the body-fixed frame (x to longitude 0 on the equator, y to 90° E, z to the north pole);
 * - `bool <name>(vec2 pixel, vec3 screen, vec2 origin, mat3 rotation, out vec2 lonLat)`: the same as east-positive
 *   longitude in (-180°, 180°] and north-positive latitude, in degrees.
 *
 * Each returns false where d3's map shows nothing (outside the outline, the clip angle or Mercator's band; the
 * viewport is not tested). `screen`, `origin` and `rotation` are the uniforms of `inverseUniforms`. A pixel of a
 * fragment shader is `vec2(gl_FragCoord.x, height - gl_FragCoord.y) * cssPixelsPerDevicePixel`. Give two inverses two
 * names to have both in one shader (a transition from one map to another).
 */
export function inverseShader(inverse: GlslInverse, names: GlslInverseNames = {}): string {
  const name = names.name ?? 'orbcraftInverse'
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name.startsWith('gl_')) throw Error(`Not a GLSL name: ${name}`)
  return `bool ${name}Raw(vec2 p,out vec3 v){${inverse.glsl}}
bool ${name}Direction(vec2 pixel,vec3 screen,vec2 origin,mat3 rotation,out vec3 direction){
vec2 p=vec2(pixel.x-screen.x,screen.y-pixel.y)*screen.z+origin;vec3 v;
if(!${name}Raw(p,v))return false;direction=rotation*v;return true;}
bool ${name}(vec2 pixel,vec3 screen,vec2 origin,mat3 rotation,out vec2 lonLat){
vec3 d;if(!${name}Direction(pixel,screen,origin,rotation,d))return false;
float r=length(d.xy);lonLat=degrees(vec2(r>0.?atan(d.y,d.x):0.,atan(d.z,r)));return true;}
`
}
