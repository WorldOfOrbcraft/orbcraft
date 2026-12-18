// Incandescent point lights for globe shaders: an impact fireball or a molten body lighting a nearby planet
// (docs/render-0290.md §4). Each source is a sphere of radius a at temperature T radiating as a grey body; the
// irradiance it puts on a surface at distance d is E = ε·π·B(T)·(a/d)²·cos θ (a uniformly bright sphere, Lambert's
// law; Modest 2013, "Radiative Heat Transfer", §4.5), summed with the sun and shadowed by the same casters as the sun.
// Colour is the Planck radiance at the three primary wavelengths of `thermalRadiance`, so the scale is that of the
// display convention: a white Lambert surface under the sun at 1 AU reflects radiance 1. A 3000 K melt therefore lights
// a surface three fireball radii away about 370 times as strongly as 1 AU sunlight in red (σT⁴ = 4.6 MW/m² against
// 1361 W/m²); a host's tone mapping or exposure decides how that shows.
import {discOverlap, ECLIPSE_CAPACITY, type EclipseBody} from './eclipse'
import {thermalRadiance} from './physicalSurface'

export const POINT_LIGHT_CAPACITY = 4

/** One incandescent sphere. Centre relative to the receiver, in its axes; lengths in the receiver's unit. */
export interface PointLightSource extends EclipseBody {
  /** Surface temperature, K. */
  readonly temperatureK: number
  /** Grey-body emissivity, 0 to 1. Default 1. */
  readonly emissivity?: number
}

/** Prepared for one receiver, positions in receiver radii. Treat as immutable. */
export interface PointLightField {
  /** x, y, z, radius per source, receiver radii. */
  readonly lights: Float32Array
  /** Irradiance one receiver radius from each centre, relative to the reference sunlight, linear RGB. */
  readonly colors: Float32Array
  readonly count: number
  /** Sources beyond the capacity, dropped after sorting by peak irradiance on the receiver. */
  readonly omitted: number
  /** The sources also light the clouds, the air and the rings (0.30, docs/render-0300.md §2). False: the ground only. */
  readonly layers?: boolean
}

export interface PointLightOptions {
  /**
   * Also light what lies above the ground (0.30, docs/render-0300.md §2): cloud decks and cloud images, the air (the
   * scattering shell, the aerial perspective, the disc's limb halo and haze) and the rings, each with the source's
   * own direction, distance and the receiver's shadow. Default false, the 0.29 output: only the ground is lit.
   */
  readonly layers?: boolean
}

/**
 * Prepare up to four sources for one receiver of radius `radius`. `sunScale` is the receiver's sunlight relative to
 * 1 AU (1 / distance² in AU; default 1), so the light keeps its ratio to the sun the receiver actually gets. Sources
 * that are not finite, have no size, are not above 0 K or enclose the receiver's centre are skipped. Undefined when
 * nothing is left.
 */
export function createPointLights(radius: number, sources: Iterable<PointLightSource>, sunScale = 1, options: PointLightOptions = {}): PointLightField | undefined {
  if (!(radius > 0 && Number.isFinite(radius)) || !(sunScale > 0 && Number.isFinite(sunScale))) throw new RangeError('Invalid point-light receiver')
  const kept: {source: PointLightSource; rgb: Float64Array; peak: number}[] = []
  for (const source of sources) {
    const {x, y, z, radius: a, temperatureK} = source, emissivity = source.emissivity ?? 1
    if (![x, y, z, a, temperatureK].every(Number.isFinite) || !(a > 0) || !(temperatureK > 0) || !(emissivity >= 0 && emissivity <= 1)) continue
    const distance = Math.hypot(x, y, z)
    if (!(distance > a)) continue
    const rgb = thermalRadiance(temperatureK)
    // E at one receiver radius from the centre: π·B·(a/R)² relative to π·B_sun-at-1-AU (thermalRadiance's ratio).
    const scale = emissivity * (a / radius) ** 2 / sunScale
    for (let c = 0; c < 3; c++) rgb[c] *= scale
    const nearest = Math.max(distance - radius, a) / radius
    kept.push({source, rgb, peak: Math.max(rgb[0], rgb[1], rgb[2]) / (nearest * nearest)})
  }
  if (!kept.length) return
  kept.sort((a, b) => b.peak - a.peak)
  const count = Math.min(kept.length, POINT_LIGHT_CAPACITY)
  const lights = new Float32Array(POINT_LIGHT_CAPACITY * 4), colors = new Float32Array(POINT_LIGHT_CAPACITY * 3)
  for (let i = 0; i < count; i++) {
    const {source: s, rgb} = kept[i]
    lights.set([s.x / radius, s.y / radius, s.z / radius, s.radius / radius], i * 4)
    colors.set(rgb, i * 3)
  }
  return {lights, colors, count, omitted: kept.length - count, ...(options.layers ? {layers: true} : {})}
}

// Irradiance from a sphere partly below the local horizon: n·l above sin α, (n·l + sin α)² / (4 sin α) across the
// horizon band, a smooth stand-in for the exact form (Snyder 1996, "Area light sources for real-time graphics";
// Lagarde & de Rousiers 2014, "Moving Frostbite to PBR", §4.7.2), exact at both ends of the band.
function horizon(nl: number, s: number) {
  return nl >= s ? nl : nl > -s ? (nl + s) * (nl + s) / (4 * s) : 0
}

/**
 * CPU counterpart of `ocPointIrradiance`: irradiance at the surface point q (receiver radii) with unit normal n,
 * relative to the reference sunlight, per channel, added to `out`. Casters from an eclipse field (same axes, receiver
 * radii) shadow each source by the overlap of their discs, as `eclipseVisibility` does for the sun.
 */
export function addPointIrradiance(field: PointLightField, qx: number, qy: number, qz: number, nx: number, ny: number, nz: number,
  out: Float32Array | Float64Array | number[], casters?: {readonly casters: Float32Array; readonly count: number}) {
  for (let i = 0; i < field.count; i++) {
    const k = i * 4, a = field.lights[k + 3]
    let dx = field.lights[k] - qx, dy = field.lights[k + 1] - qy, dz = field.lights[k + 2] - qz
    const d2 = Math.max(dx * dx + dy * dy + dz * dz, a * a), d = Math.sqrt(d2)
    dx /= d; dy /= d; dz /= d
    const s = Math.min(1, a / d), lit = horizon(nx * dx + ny * dy + nz * dz, s)
    if (!(lit > 0)) continue
    let visible = 1
    if (casters) for (let j = 0; j < casters.count * 4; j += 4) {
      const cx = casters.casters[j] - qx, cy = casters.casters[j + 1] - qy, cz = casters.casters[j + 2] - qz
      const range = Math.hypot(cx, cy, cz), along = cx * dx + cy * dy + cz * dz
      if (!(along > 0) || range >= d) continue
      const across = Math.hypot(cy * dz - cz * dy, cz * dx - cx * dz, cx * dy - cy * dx)
      visible = Math.min(visible, 1 - discOverlap(Math.asin(s), Math.asin(Math.min(1, casters.casters[j + 3] / range)), Math.atan2(across, along)))
    }
    for (let c = 0; c < 3; c++) out[c] += field.colors[i * 3 + c] * lit * visible / d2
  }
  return out
}

/** CPU counterpart of `ocPointFlux` (0.30): irradiance at q from every source at normal incidence, with the receiver's
 * shadow (a unit sphere at the origin, soft edge ±1.5 %), added to `out`. For air and cloud layers. */
export function addPointFlux(field: PointLightField, qx: number, qy: number, qz: number, out: Float32Array | Float64Array | number[]) {
  for (let i = 0; i < field.count; i++) {
    const k = i * 4, a = field.lights[k + 3]
    let dx = field.lights[k] - qx, dy = field.lights[k + 1] - qy, dz = field.lights[k + 2] - qz
    const d2 = Math.max(dx * dx + dy * dy + dz * dz, a * a), d = Math.sqrt(d2)
    dx /= d; dy /= d; dz /= d
    const t = Math.min(d, Math.max(0, -(qx * dx + qy * dy + qz * dz)))
    let shadow = 1
    if (t > 0) {
      const m = Math.hypot(qx + dx * t, qy + dy * t, qz + dz * t), x = Math.min(1, Math.max(0, (m - .985) / .03))
      shadow = x * x * (3 - 2 * x)
    }
    for (let c = 0; c < 3; c++) out[c] += field.colors[i * 3 + c] * shadow / d2
  }
  return out
}

/**
 * GLSL. Requires `eclipseGLSL` before it (its casters shadow each source). Declares `ocPointLights[4]`,
 * `ocPointColors[4]` and `ocPointCount`, and `ocPointIrradiance(q, n)`: irradiance relative to the reference sunlight
 * at q (receiver radii, the eclipse axes) on unit normal n. Zero while `ocPointCount` is 0.
 */
export const pointLightUniformsGLSL = `
uniform vec4 ocPointLights[${POINT_LIGHT_CAPACITY}];
uniform vec3 ocPointColors[${POINT_LIGHT_CAPACITY}];
uniform int ocPointCount;
uniform float ocPointLayers;
`

/**
 * GLSL after `pointLightUniformsGLSL` (0.30, docs/render-0300.md §2): light on what has no single surface normal, at q
 * in receiver radii. The receiver, a unit sphere at the origin, shadows each source with a soft edge of ±1.5 % of its
 * radius (no caster shadows here).
 *
 * - `ocPointPlanetShadow(q, l, d)`: 0 where the segment from q toward a source at distance d along unit l passes
 *   through the receiver, else 1.
 * - `ocPointFlux(q)`: irradiance on a sphere at q from all sources at normal incidence, Σ E·(a/d)² (air: the phase
 *   function goes on top).
 * - `ocPointLayerIrradiance(q, axis)`: on a thin layer with normal `axis`, lit from either side, Σ E·|axis·l|.
 */
export const pointLayerGLSL = `
float ocPointPlanetShadow(vec3 q, vec3 l, float d) {
  float t = clamp(-dot(q, l), 0., d);
  return t > 0. ? smoothstep(.985, 1.015, length(q + l * t)) : 1.;
}
vec3 ocPointFlux(vec3 q) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < ${POINT_LIGHT_CAPACITY}; ++i) {
    if (i >= ocPointCount) break;
    vec3 delta = ocPointLights[i].xyz - q;
    float a = ocPointLights[i].w, d2 = max(dot(delta, delta), a * a), d = sqrt(d2);
    sum += ocPointColors[i] * (ocPointPlanetShadow(q, delta / d, d) / d2);
  }
  return sum;
}
vec3 ocPointLayerIrradiance(vec3 q, vec3 axis) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < ${POINT_LIGHT_CAPACITY}; ++i) {
    if (i >= ocPointCount) break;
    vec3 delta = ocPointLights[i].xyz - q;
    float a = ocPointLights[i].w, d2 = max(dot(delta, delta), a * a), d = sqrt(d2);
    vec3 l = delta / d;
    sum += ocPointColors[i] * (abs(dot(axis, l)) * ocPointPlanetShadow(q, l, d) / d2);
  }
  return sum;
}
`

export const pointLightGLSL = pointLightUniformsGLSL + `
vec3 ocPointIrradiance(vec3 q, vec3 n) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < ${POINT_LIGHT_CAPACITY}; ++i) {
    if (i >= ocPointCount) break;
    vec3 delta = ocPointLights[i].xyz - q;
    float a = ocPointLights[i].w;
    float d2 = max(dot(delta, delta), a * a), d = sqrt(d2);
    vec3 l = delta / d;
    float s = min(1., a / d), nl = dot(n, l);
    float lit = nl >= s ? nl : nl > -s ? (nl + s) * (nl + s) / (4. * s) : 0.;
    if (lit <= 0.) continue;
    float visible = 1.;
    for (int j = 0; j < ${ECLIPSE_CAPACITY}; ++j) {
      if (j >= ocCasterCount) break;
      vec3 c = ocCasters[j].xyz - q;
      float range = length(c), along = dot(c, l);
      if (along <= 0. || range >= d) continue;
      visible = min(visible, 1. - ocDiscOverlap(ocHalfAngle(s), ocHalfAngle(ocCasters[j].w / range), atan(length(cross(c, l)), along)));
    }
    sum += ocPointColors[i] * (lit * visible / d2);
  }
  return sum;
}
` + pointLayerGLSL

export const pointLightUniformNames = ['ocPointLights[0]', 'ocPointColors[0]', 'ocPointCount', 'ocPointLayers'] as const

/** Upload one field (or none) for a program using pointLightGLSL. */
export function bindPointLights(gl: WebGL2RenderingContext, uniforms: Record<typeof pointLightUniformNames[number], WebGLUniformLocation | null>, field?: PointLightField) {
  gl.uniform1i(uniforms.ocPointCount, field?.count ?? 0)
  gl.uniform1f(uniforms.ocPointLayers, field?.layers ? 1 : 0)
  if (!field) return
  gl.uniform4fv(uniforms['ocPointLights[0]'], field.lights)
  gl.uniform3fv(uniforms['ocPointColors[0]'], field.colors)
}
