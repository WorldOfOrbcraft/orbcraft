// GLSL of the universe layers (0.51, docs/guides/universe.md): star sprites with relative-to-eye positions, planet
// LOD patches lit by the 0.49 realism air, and the HDR composite. Shared by the WebGL2 renderer (`./renderer`) and
// the three.js adapter (`three/universe`), which wraps the same bodies in its own declarations.
import {atmosphereScatteringGLSL} from '../atmosphereScattering'
import {airGroundGLSL} from '../realism/airGround'
import {relativeToEyeGLSL} from '../../universe/precision'
import {starSpriteGLSL, moffatAlpha, moffatVolume, resolveStarDisplay, type StarDisplay} from '../../universe/photometry'

/** Uniform values of a star display: `ocStarDisplay` (m_ref, exposure, cutoff, max radius), `ocStarShape` (core α, core volume, glare α, glare volume), `ocStarBeta`, `ocStarGlare`. */
export function starDisplayUniforms(display: StarDisplay = {}) {
  const d = resolveStarDisplay(display)
  const a = moffatAlpha(d.fwhmPx, d.beta), ag = moffatAlpha(d.fwhmPx * d.glareScale, d.glareBeta)
  return {
    display: [d.referenceMagnitude, d.exposure, d.cutoff, d.maxRadiusPx] as [number, number, number, number],
    shape: [a, moffatVolume(a, d.beta), ag, moffatVolume(ag, d.glareBeta)] as [number, number, number, number],
    beta: [d.beta, d.glareBeta] as [number, number],
    glare: d.glare,
  }
}

/**
 * Vertex body of a star sprite. Inputs: `aHigh`, `aLow` (position halves, parsecs), `aAbsMag`, `aColour`. The
 * host supplies `ocView` (world → camera rotation) and `ocProjection`. Stars are drawn at infinity in their
 * direction from the eye (`w = 0`), before opaque geometry, so they need no depth.
 */
export const starVertexGLSL = `${relativeToEyeGLSL}
uniform vec4 ocStarDisplay, ocStarShape;
uniform vec2 ocStarBeta;
uniform float ocStarGlare;
out vec3 vStarColour;
out vec4 vStarSprite;
out float vStarSize;
void ocStar(vec3 high, vec3 low, float absMag, vec3 colour, mat4 view, mat4 projection) {
  vec3 rel = ocRelativeToEye(high, low);
  float d = max(length(rel), 1e-12);
  // m = M + 5 log10(d / 10 pc); energy = exposure · 10^(−0.4 (m − m_ref)).
  float m = absMag + 5. * log2(d * .1) * .30103;
  float energy = ocStarDisplay.y * exp2(-1.3287712 * (m - ocStarDisplay.x));
  float peak = energy * (1. - ocStarGlare) / ocStarShape.y, glare = energy * ocStarGlare / ocStarShape.w;
  float cutoff = ocStarDisplay.z;
  if (peak + glare < cutoff) {gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; vStarSize = 0.; return;}
  float reach = peak > cutoff ? ocStarShape.x * sqrt(max(0., pow(peak / cutoff, 1. / ocStarBeta.x) - 1.)) : 0.;
  float reachGlare = glare > cutoff ? ocStarShape.z * sqrt(max(0., pow(glare / cutoff, 1. / ocStarBeta.y) - 1.)) : 0.;
  float radius = min(ocStarDisplay.w, max(1., max(reach, reachGlare)));
  vec4 clip = projection * vec4((view * vec4(rel / d, 0.)).xyz, 0.);
  clip.z = 0.;
  gl_Position = clip;
  vStarSize = 2. * radius + 1.;
  gl_PointSize = vStarSize;
  vStarColour = colour;
  vStarSprite = vec4(peak, glare, ocStarShape.x, ocStarShape.z);
}
`

/** Fragment body: `vec3 ocStarFragment(vec2 pointCoord, bool hdr)`. */
export const starFragmentGLSL = `${starSpriteGLSL}
in vec3 vStarColour;
in vec4 vStarSprite;
in float vStarSize;
vec3 ocStarFragment(vec2 pointCoord, bool hdr) {
  float r = length(pointCoord - .5) * vStarSize;
  // (1 − (r/r_max)²)² takes the profile to zero at the sprite's edge, so a clamped glare leaves no square.
  float edge = clamp(1. - 4. * dot(pointCoord - .5, pointCoord - .5), 0., 1.);
  float i = ocStarIntensity(r, vStarSprite) * edge * edge;
  return vStarColour * (hdr ? i : 1. - exp(-i));
}
`

/**
 * Patch vertex body: `vec3 ocPatchRelative(vec3 position, mat3 body, vec3 offset)` = body·position + offset, the
 * vertex relative to the eye in the universe frame (offset formed in float64 by the host).
 */
export const patchVertexGLSL = `
out vec3 vPatchRel;
out vec3 vPatchNormal;
out vec2 vPatchUv;
vec3 ocPatchRelative(vec3 position, vec3 normal, vec2 uv, mat3 body, vec3 offset) {
  vec3 rel = body * position + offset;
  vPatchRel = rel;
  vPatchNormal = body * normal;
  vPatchUv = uv;
  return rel;
}
`

/**
 * Patch fragment body: physical Lambert in the realism convention (a white surface under a zenith sun has radiance
 * 1) with the 0.49 air (single scattering; the ozone and multiple-scattering table is not bound here):
 * `vec3 ocPatchRadiance(vec3 albedo)`. Uniforms: `ocPatchEye` (eye − centre in planet radii), `ocPatchRadius` (m),
 * `ocPatchAir` (1 on, 0 off); the air's uniforms (`ocAir`, `ocAirSun`, …) as `atmosphereUniforms` gives them.
 */
export const patchFragmentGLSL = `${atmosphereScatteringGLSL}${airGroundGLSL}
in vec3 vPatchRel;
in vec3 vPatchNormal;
in vec2 vPatchUv;
uniform vec3 ocPatchEye;
uniform float ocPatchRadius, ocPatchAir;
vec3 ocPatchRadiance(vec3 albedo) {
  vec3 n = normalize(vPatchNormal);
  float mu = max(dot(n, ocAirSun), 0.);
  vec3 sunT = vec3(1.), inscatter = vec3(0.), viewT = vec3(1.);
  if (ocPatchAir > .5) {
    vec3 rel = vPatchRel / ocPatchRadius;
    float t = length(rel);
    vec3 d = rel / max(t, 1e-20);
    sunT = ocAirSunTransmittance(ocPatchEye + rel);
    vec2 seg = ocAirSegment(ocPatchEye, d, t);
    if (seg.y > seg.x) inscatter = ocAirScatterGround(ocPatchEye, d, seg.x, seg.y, false, viewT);
  }
  return albedo * mu * sunT * viewT + inscatter;
}
vec3 ocSrgbToLinear(vec3 c) {return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c));}
`

/**
 * Sky of a planet's air seen from the eye (`ocSky(o, d, out T)`): single scattering along the ray from the eye to
 * the ground sphere or out of the air, in the realism convention, and its transmittance. Drawn before the patches,
 * which carry their own aerial perspective, so the sky shows where no ground is drawn.
 */
export const skyFragmentGLSL = `${atmosphereScatteringGLSL}
vec3 ocSky(vec3 o, vec3 d, out vec3 T) {
  T = vec3(1.);
  float b = dot(o, d), c = dot(o, o) - 1., disc = b * b - c;
  float ground = disc > 0. && -b - sqrt(disc) > 0. ? -b - sqrt(disc) : 1e9;
  vec2 seg = ocAirSegment(o, d, ground);
  if (seg.y <= seg.x) return vec3(0.);
  return ocAirScatter(o, d, seg.x, seg.y, 16, T);
}
`

/**
 * Composite: the shoulder curve of `three/toneMapping` (knee 0.76, desaturation 0.15: Khronos PBR Neutral's
 * shoulder without its toe) then the sRGB transfer, `vec3 ocComposite(vec3 radiance)`.
 */
export const compositeGLSL = `
vec3 ocShoulder(vec3 color) {
  float peak = max(color.r, max(color.g, color.b));
  if (peak <= .76) return color;
  float d = .24;
  float next = 1. - d * d / (peak + d - .76);
  color *= next / peak;
  float blend = 1. - 1. / (.15 * (peak - next) + 1.);
  return mix(color, vec3(next), blend);
}
vec3 ocLinearToSrgb(vec3 c) {return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));}
vec3 ocComposite(vec3 radiance) {return ocLinearToSrgb(clamp(ocShoulder(max(radiance, 0.)), 0., 1.));}
`
