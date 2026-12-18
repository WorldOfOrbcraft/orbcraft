/** One-dimensional samples at bin centres across a circular annulus.
 * Radii are in equatorial body radii. RGB is display sRGB. Alpha encodes
 * normal optical depth linearly from zero to maxDepth, not opacity.
 * Keep the array immutable for the lifetime of the binding. */
export interface RingProfile {
  readonly inner: number
  readonly outer: number
  readonly maxDepth: number
  readonly rgba: Uint8Array
}

export function ringWidth(profile: RingProfile) {
  const width = profile.rgba.length / 4
  if (![profile.inner, profile.outer, profile.maxDepth].every(Number.isFinite) ||
      profile.inner <= 1 || profile.outer <= profile.inner || profile.maxDepth <= 0 ||
      !(profile.rgba instanceof Uint8Array) || !Number.isInteger(width) || width < 2)
    throw new RangeError('Ring profile requires an exterior annulus and at least two RGBA bins')
  return width
}

// Both the ray-cast disc and the Three scene use the same photometric approximation.
// Supply a *radial* pixel width. Implicit texture derivatives are undefined in a branch.
export const ringSampling = `
uniform sampler2D ocRingBands;
uniform vec3 ocRingRange;
vec4 ocRingBand(float r, float footprint) {
  float w = ocRingRange.y - ocRingRange.x;
  float u = (r - ocRingRange.x) / w;
  float lod = log2(max(1., footprint * float(textureSize(ocRingBands, 0).x) / w));
  vec4 values = textureLod(ocRingBands, vec2(clamp(u,0.,1.), .5), lod);
  values.a *= ocRingRange.z;
  return values;
}
float ocRingTransmission(vec3 s, vec3 axis, vec3 sun, float footprint) {
  float k = dot(axis, sun);
  if (abs(k) < .00001) return 1.;
  float t = -dot(s, axis)/k;
  if (t <= 0.) return 1.;
  float r = length(s+t*sun);
  if (r < ocRingRange.x || r > ocRingRange.y) return 1.;
  return exp(-ocRingBand(r, footprint).a / abs(k));
}
`

export const ringLighting = `
vec4 ocRingLight(vec3 p, vec3 axis, vec3 eye, vec3 sun, float footprint, float polarInvSq) {
  float r = length(p);
  vec4 band = ocRingBand(r, footprint);
  float mu = dot(axis, eye), solar = dot(axis, sun);
  float alpha = 1. - exp(-band.a / max(.006, abs(mu)));
  float d = dot(p, sun);
  // The sample is in the equatorial plane. The closest point on its ray
  // in the spheroid's metric has squared radius r² - (p·sun)² / (sun·Q·sun).
  float q = 1. + (polarInvSq - 1.) * solar*solar;
  float shadow = d < 0. ? smoothstep(.988, 1.012, r*r - d*d / q) : 1.;
  // Dark face: the densest rings transmit the least light. No attempt to
  // reconstruct the phase function or to turn a colour mosaic into albedo.
  float incidence = abs(solar);
  float diffuse = mu * solar >= 0. ? .24 + 1.25 * sqrt(incidence) :
    (.10 + .99 * exp(-band.a * 1.9)) * sqrt(incidence);
  float reflected = .018 + .084 * max(0., -d / r) / (r*r);
  vec3 rgb = pow(band.rgb, vec3(2.2)) * (reflected + diffuse * shadow);
  return vec4(rgb, alpha);
}
`

/**
 * Point sources on the ring layer (0.30, docs/render-0300.md §2), after `ringSampling` and the point-light uniforms
 * and `pointLayerGLSL`: the lit-face and dark-face diffuse laws of `ocRingLight` without its ambient floor, with each
 * source's own direction and distance, shadowed by the planet. Linear radiance, added to `ocRingLight`'s.
 */
export const ringPointLighting = `
vec3 ocRingPointLight(vec3 p, vec3 axis, vec3 eye, float footprint) {
  vec4 band = ocRingBand(length(p), footprint);
  float mu = dot(axis, eye);
  vec3 sum = vec3(0.);
  for (int i = 0; i < 4; ++i) {
    if (i >= ocPointCount) break;
    vec3 delta = ocPointLights[i].xyz - p;
    float a = ocPointLights[i].w, d2 = max(dot(delta, delta), a * a), d = sqrt(d2);
    vec3 l = delta / d;
    float solar = dot(axis, l), incidence = sqrt(abs(solar));
    float diffuse = mu * solar >= 0. ? 1.25 * incidence : (.10 + .99 * exp(-band.a * 1.9)) * incidence;
    sum += ocPointColors[i] * (diffuse * ocPointPlanetShadow(p, l, d) / d2);
  }
  return pow(band.rgb, vec3(2.2)) * sum;
}
`
