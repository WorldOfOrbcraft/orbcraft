import {surfaceResponseGLSL} from '../physicalSurface'
import {FORCE_SURFACE as S, WATER_SLOPE_SCALE as SLOPE_SCALE, waterPlaneGLSL} from '../waterPlane'
import {cubicGridGLSL} from '../cubicGrid'
import {logFieldGLSL} from '../../core/fieldScale'

/** Stable material codes for custom sphere shaders. */
export const FORCE_MATERIAL_CODES = {ocean: 0, rock: 1, ice: 2, magma: 3, gas: 4, star: 5} as const

/** Optional CPU diagnostics only. The material reads the resolved velocity field. */
export const FORCE_FIELD_STORMS = 8

// Ground and seismic slopes are exaggerated only for display. Water uses the shared logarithmic tilt.
// `seismicLog` (0.29) is the slope per unit of logarithmic shake display value per radian of arc, the same on any
// radius: a far-field ring one decade above its surroundings (0.2 of a five-decade scale) over a 2° flank tilts the
// normal by about 1.4 before the limit. The linear `seismic` gain leaves a 10⁻³ m/s ring below a tenth of a level.
export const FORCE_DISPLAY_GAIN = {terrain:12, seismic:18000, seismicLog:.25, limit:3.5} as const

const f = (x: number) => Number.isInteger(x) ? x + '.' : String(x)
const v3 = (c: readonly number[]) => `vec3(${c.map(f).join(',')})`

/** Shared material stage. Directions are local, +Y north and +Z on the prime meridian.
 * No drawing primitives, independent animation clock, storm centres or event geometry.
 * Coverage fields use a bounded cubic B-spline (convex weights, no overshoot) over the solver cells.
 * See docs/disc-field.md for the display scales used to resolve small slopes. */
function makeForceFieldShader(): string {return `
${surfaceResponseGLSL}
uniform highp sampler2D ocFieldA; // height delta km, surface displacement m, heat, ground motion
uniform highp sampler2D ocFieldB; // speed m/s, change in wet coverage, optional inverse flow east/north radians
uniform highp sampler2D ocFieldC; // water worlds: foam, fluid presence, free-surface slope east/north (thousandths)
uniform vec4 ocFieldClock; // 1/radius in metres, enabled, texel size xy
uniform vec4 ocFieldMetric; // peak terrain, wave on the water plane (0 without one), shake, flag for inverse flow
uniform vec4 ocFieldThermal; // field surface kelvin, kelvin per unit heat, displayed surface kelvin, exposed melt kelvin
uniform int ocFieldMode;
uniform vec2 ocFieldShake; // logarithmic shake display: floor m/s and decades (0.29); zero decades keeps the linear gain
${logFieldGLSL}
vec2 ocFUV(vec3 n) {
  return vec2(atan(n.x, n.z) * .15915494 + .5, .5 - asin(clamp(n.y, -1.0, 1.0)) * .31830989);
}

void ocFBasis(vec3 n, out vec3 east, out vec3 north) {
  vec3 e = vec3(n.z, 0.0, -n.x);
  float l = length(e);
  east = l > 1e-5 ? e / l : vec3(1.0, 0.0, 0.0);
  north = cross(n, east);
}

// The surface stage leaves its smoothed field sample for the light stage of the same fragment.
vec4 ocFCellA = vec4(0.);
bool ocFCellReady = false;
// Keep the bounded, enhanced diffuse relief out of the very narrow specular lobe.
// xyz is the added diffuse slope, w takes it back to physical rise/run (same direction).
vec4 ocFWave = vec4(0.);

${cubicGridGLSL}
${waterPlaneGLSL}
vec4 ocFSmooth(highp sampler2D t, vec2 uv) {
  return ocCubicGrid(t, uv, ocFieldClock.zw);
}

// Advection follows the material. Wind carries a cloud deck across fixed ground.
vec3 ocFieldCloud(vec3 n) {
  if (ocFieldClock.y == 0.0 || ocFieldMetric.w == 0.0) return n;
  vec3 east, north;
  ocFBasis(n, east, north);
  return ocAdvectedRay(n, east, north, textureLod(ocFieldB, ocFUV(n), 0.).zw);
}

vec3 ocFieldWarp(vec3 n) {
  return ocFieldMode >= 4 ? ocFieldCloud(n) : n;
}

// Ground slopes in local metres. The gains resolve otherwise subpixel relief on a whole-planet display.
vec2 ocFGradient(vec2 uv, vec3 n) {
  if (ocFieldMetric.x + ocFieldMetric.z == 0.0) return vec2(0.);
  vec2 texel = ocFieldClock.zw;
  vec4 east = textureLod(ocFieldA, uv + vec2(texel.x,0),0.), west = textureLod(ocFieldA,uv - vec2(texel.x,0),0.);
  vec4 south = textureLod(ocFieldA, uv - vec2(0,texel.y),0.), north = textureLod(ocFieldA,uv + vec2(0,texel.y),0.);
  vec4 ew = east - west;
  vec4 ns = south - north;
  float seismic = ${f(FORCE_DISPLAY_GAIN.seismic)};
  if (ocFieldShake.y > 0.) {
    // Slopes of the logarithmic display value per radian of arc, independent of the planet's radius.
    ew.w = ocLogField(east.w, ocFieldShake) - ocLogField(west.w, ocFieldShake);
    ns.w = ocLogField(south.w, ocFieldShake) - ocLogField(north.w, ocFieldShake);
    seismic = ${f(FORCE_DISPLAY_GAIN.seismicLog)} / max(ocFieldClock.x, 1e-20);
  }
  float lonScale = max(length(n.xz), 1.57079633 * texel.y);
  vec2 radians = texel * vec2(6.28318531 * lonScale, 3.14159265);
  vec2 run = (.5 * ocFieldClock.x) / radians;
  vec2 g = run * (vec2(ew.x, ns.x) * 1000. * ${f(FORCE_DISPLAY_GAIN.terrain)} + vec2(ew.w, ns.w) * seismic);
  // Keep the direction of large normals, including at a pole.
  return g * inversesqrt(1. + dot(g,g) * ${FORCE_DISPLAY_GAIN.limit});
}

void ocFieldSurface(vec3 n, inout float water, inout vec3 albedo, inout vec3 slope, inout float spec, inout float rough) {
  if (ocFieldClock.y == 0. || ocFieldMode >= 4) return;
  vec2 uv = ocFUV(n);
  vec4 a = ocFSmooth(ocFieldA, uv);
  ocFCellA = a;
  ocFCellReady = true;
  vec3 east, north;
  ocFBasis(n, east, north);
  if (ocFieldMode == 0) {
    vec2 motion = ocFSmooth(ocFieldB, uv).xy;
    // Keep the observed coast unless the solver resolved a wet/dry transition there.
    float flood = clamp(motion.y, 0., 1.), exposed = clamp(-motion.y, 0., 1.);
    if (flood + exposed > 0.) {
      // Shallow sediment-laden water over wet ground; deeper water hides the ground.
      float turbid = 1. - exp(-max(a.y, 0.) / ${f(S.turbidDepthM)});
      vec3 flooded = mix(albedo * .6, ${v3(S.turbid)}, turbid);
      albedo = mix(mix(albedo, flooded, flood), ${v3(S.mud)}, exposed);
      water = mix(mix(water, 1., flood), 0., exposed);
      spec = mix(mix(spec, .58, flood), 0., exposed);
      rough = mix(mix(rough, .21, flood), .6, exposed);
      slope *= 1. - flood;
    }
    float sea = water;
    vec2 g = ocFGradient(uv, n) * (1. - sea);
    slope += east * g.x + north * g.y;
    // Unresolved wind chop is independent of the resolved free-surface wave.
    if (sea > 0. && motion.x > 0.) {
      float r2 = rough * rough;
      rough = sqrt(sqrt(r2 * r2 + 2. * ${f(S.coxMunk)} * motion.x * sea));
    }
    if (ocFieldMetric.y > 0. && sea > 0.) {
      vec4 c = ocFSmooth(ocFieldC, uv);
      // Resolved surface slope tilts the normal; only breaking water changes the albedo.
      vec2 actual = c.zw * ${f(1 / SLOPE_SCALE)};
      vec2 display = ocWaterTilt(actual);
      ocFWave = vec4((east * display.x + north * display.y) * sea * c.y,
                     length(actual) / max(length(display), 1.e-12));
      slope += ocFWave.xyz;
      float foam = clamp(c.x, 0., 1.) * sea;
      albedo = mix(albedo, ${v3(S.foam)}, foam);
      rough = mix(rough, .9, foam);
      spec *= 1. - foam;
    }
    albedo *= ocRockAlbedoFactor(a.x * 1000., a.z, sea);
    return;
  }
  vec2 g = ocFGradient(uv, n);
  slope += east * g.x + north * g.y;
  if (ocFieldMode == 2) {
    float moved = smoothstep(.01,1.,abs(a.x));
    // Fractured ice scatters. Melting reduces diffuse reflectance and increases glint.
    float melt = smoothstep(.04,.83,a.z);
    albedo = mix(albedo,vec3(.78,.84,.87), .36*moved) * (1. - .31*melt);
    spec += .42 * melt;
    rough = mix(rough, .17, melt);
  } else {
    // Fresh rock and excavated material darken the surface according to displaced depth.
    albedo *= ocRockAlbedoFactor(a.x * 1000., a.z, 0.);
  }
}

// Reconstructing coarse cell temperatures across a fine shoreline must not make the sea emit.
float ocFGroundTransmission(float water) {
  return ocFieldMode == 0 ? 1. - clamp(water, 0., 1.) : 1.;
}

// Retained for hosts with their own BRDF. Only dynamic heat emits light: blackbody radiance above the
// material's own surface temperature, relative to a sunlit white Lambertian surface.
void ocFTransmittedLight(vec3 n, float transmission, inout vec3 lit) {
  if (ocFieldClock.y == 0. || ocFieldMode == 2) return;
  vec4 a = ocFCellReady ? ocFCellA : ocFSmooth(ocFieldA, ocFUV(n));
  float heat = a.z;
  if (ocFieldMode == 5) lit *= 1. + heat * .46;
  else if (ocFieldMode == 4) lit *= 1. + heat * .12;
  else {
    float kelvin = ocFieldThermal.x + max(heat, 0.) * ocFieldThermal.y, shown = max(ocFieldThermal.x, ocFieldThermal.z);
    float exposed = ocFieldThermal.w > 0. ? smoothstep(.01, 1., abs(a.x)) : 0.;
    lit += transmission * ocFThermal(mix(kelvin, max(kelvin, ocFieldThermal.w), exposed), shown);
  }
}
void ocFieldLight(vec3 n, vec3 view, float water, inout vec3 lit) {
  ocFTransmittedLight(n, ocFGroundTransmission(water), lit);
}
`}
export const forceFieldShader: string = /* @__PURE__ */ makeForceFieldShader()
