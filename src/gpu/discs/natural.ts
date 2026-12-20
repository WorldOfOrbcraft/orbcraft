import {eclipseGLSL} from '../eclipse'
import {pointLightGLSL} from '../pointLights'
import {globeSampler} from '../globeSampler'
import {cloudImageGLSL} from '../cloudImage'
import {ringSampling, ringLighting, ringPointLighting} from '../ringProfile'
import {forceFieldShader} from './forceShader'
import {gasMaterial, icePalette, oceanPalette, previewGround, terrainElevation, terrainStart} from './groundPreview'
import {magmaMaterial} from './magma'
import {naturalDetail} from './naturalDetail'
import {discHeader, discNoiseFor, strokeComposite} from './shaders'
import {GLINT_ALPHA2} from '../glint'
import {realismHaloFor, realismHeaderFor, realismLightingFor, REALISM_ALL} from './realism'

/**
 * The natural disc material: an opt-in program for cover-quality bodies. It lights in linear space with a
 * filmic curve, derives relief from analytic noise gradients (no per-pixel speckle), separates clouds, oceans,
 * gas bands, ice lineae, crystal facets, lava and craters, casts ring shadows both ways and draws stars as
 * limb-darkened emitters with a corona. Everything is procedural from the disc's seed, colors and options; the
 * default program is untouched, and a context that cannot compile this one falls back to it. Detail is filtered
 * against each fragment's pixel footprint (./naturalDetail), so it grows continuously as a body comes closer.
 */
// A full colour image replaces every procedural sample. Specialise the same lighting
// program at link time so software rasterisers need not evaluate masked terrain.
const naturalGround = `${terrainStart}
  // Sharp crests, from one call site too: mountain ridges on uplands and wind waves on open water, pressure
  // ridges on ice, scarps and boulders on rock. Each starts at its own scale, so it appears only as the view
  // closes in, and fades out before it could sparkle. crest.yzw is the gradient with respect to p.
${terrainElevation}
  bool rocky = uBiome == 4 || uBiome == 5;
  vec3 crestRate = sea ? vec3(40.0, 64.0, 40.0) : vec3(terran ? 3.0 : uBiome == 1 ? 8.0 : 14.0);
  float crestUnit = max(crestRate.x, crestRate.y) * unit;
  vec4 crest = vec4(0.0);
  if ((terran ? sea || elevation > .015 : uBiome == 1 || rocky) && ndBand(1.6 * crestUnit) > 0.0) {
    crest = ndRidgeD(p * crestRate + (sea ? 3.0 : 11.0), crestUnit, sea ? 4 : 5);
    crest.yzw *= crestRate;
  }
  // Impact craters on every airless solid body (rock, ice, crystal), from one call site.
  vec4 crater = vec4(0.0);
  if (rocky || uBiome == 1 || uBiome == 7) crater = craterField(n, offset, scale);

  // Each biome writes result; no block returns early, so drivers keep the branches simple.
  vec3 result = vec3(0.0);
  if (uBiome == 6) {
${gasMaterial}
  }

  if (terran) {
${oceanPalette}
    // Mountain ridges over the uplands (bare rock on crests and steep flanks) and, close up, sharp-crested wind
    // waves on open water share one ridged sum; both fade out before they could sparkle.
    float upland = (1.0 - water) * smoothstep(.015, .10, elev);
    vec4 ridge = sea ? vec4(0.0) : crest;
    vec3 waves = sea ? crest.yzw * smoothstep(0.0, .01, -elev) : vec3(0.0);
    float steep = smoothstep(1.8, 4.8, length(ridge.yzw) * upland);
    // Ground cover: canopy and field patches in bands that fade in as they resolve.
    float cover = .3 * (.5 + ndNoise(p * 9.0 - 2.0, 9.0 * unit)) + .16 * ndNoise(p * 23.0 + 4.0, 23.0 * unit)
      + .10 * ndNoise(p * 57.0 - 9.0, 57.0 * unit);
    vec3 land = mix(dry, lush, smoothstep(.38, .62, moisture));
    land = mix(land, rock, clamp(highland * .7 + .35 * upland * ridge.x + .3 * steep, 0.0, 1.0)) * (.84 + cover);
    land = mix(land, dry * 1.12, (1.0 - smoothstep(-coast, .012 + coast, elev)) * .6);
    float snow = smoothstep(.80, .90, abs(lat) + .22 * highland + .08 * (noise(p * 4.0) - .5)
      + .12 * upland * ridge.x * highland);
    vec3 col = mix(mix(land, ocean, water), vec3(.90,.94,.97), snow);
    slope = (1.0 - water) * ((.012 + .05 * highland) * toSphere * h.yzw + .012 * upland * toSphere * ridge.yzw);
    slope += water * .0002 * toSphere * waves;
    spec = mix(.03, 1.0, water * (1.0 - snow));
    rough = mix(.75, .16, water * (1.0 - snow));
    water *= 1.0 - snow;

    if (uOptions.x > .02) {
      // Clouds: warped, stretched along longitude, thinner over the subtropics; their relief lights the tops.
      // Decks are stretched along the winds and swirled; opacity grows with the density, so thin edges, streets
      // and veils let the surface through and only the thick cores are bright white.
      vec3 cp = cloudAt * (2.3 * scale) * vec3(1.0, 2.4, 1.0) + offset * 1.7 + 30.0;
      float cpUnit = 2.3 * scale * 2.4 * ndArc;
      vec3 cw = cp + 1.35 * vec3(ndFbm(cp * 1.1 + 1.7, 1.1 * cpUnit, 3), ndFbm(cp * 1.1 + 9.2, 1.1 * cpUnit, 3),
                                ndFbm(cp * 1.1 - 4.4, 1.1 * cpUnit, 3));
      vec4 cd = ndFbmD(cw * 1.3, 1.3 * 1.5 * cpUnit);
      float cn = cd.x + .05 * (abs(lat) - .3) - .04 * smoothstep(.15, .3, abs(lat));
      float veil = ndStep(.44, .62, cn), core = ndStep(.56, .76, cn);
      cloud = (.38 * veil + .5 * core) * clamp(uOptions.x * 2.2, 0.0, 1.0);
      ndCloudSlope = .007 * 1.3 * 2.3 * scale * cd.yzw * smoothstep(.45, .75, cn);
    }
    result = col;
  }

  if (uBiome == 1) {
    // Europa and Enceladus as photographed: bright ice mottled by darker, brownish chaos terrain, stained lineae
    // whose width wanders along their length with a diffuse halo of staining, double ridges and pressure ridges,
    // a fracture network close up and a few softened craters. The relief carries real shading.
${icePalette}
    float width = (.006 + .012 / (1.0 + detail)) * (.3 + 1.4 * noise(p * 2.3 + 5.0));
    // Lineae follow where noise crosses one half; its gradient there averages about one per lattice unit.
    vec4 a = noiseD(p * 1.6 + vec3(h.x * 1.2, 0, 0));
    float b = noise(p * 3.1 - 13.0 + h.x);
    float pa = length(a.yzw) * 1.6 * unit, pb = 3.1 * unit;
    float da = abs(a.x - .5), db = abs(b - .5);
    float lines = .75 * ndLine(da, .8 * width, pa) + .4 * ndLine(db, .5 * width, pb);
    float halo = .3 * ndLine(da, 3.5 * width, pa) + .15 * ndLine(db, 3.0 * width, pb);
    // Double ridges flank each wide lineament where it spans a few pixels.
    float ridgeWidth = 2.2 * width;
    float flank = smoothstep(1.5, 4.0, ridgeWidth / max(pa, 1e-6));
    // Height x^2 exp(-x^2) across the lineament: a trough on its axis between two crests, smooth everywhere.
    float x = (a.x - .5) / ridgeWidth;
    float profile = x * x * exp(-x * x);
    slope = .03 * toSphere * h.yzw
      + flank * .008 * toSphere * 1.6 * 2.0 * x * (1.0 - x * x) * exp(-x * x) / ridgeWidth * a.yzw;
    col *= (1.0 + .06 * flank * profile) * (1.0 + .10 * crest.x) * (1.0 + .12 * crater.x);
    slope += .006 * toSphere * crest.yzw + .35 * crater.yzw;
    float cracks = 0.0;
    vec3 c = p * 7.0 + 23.0;
    float rate = 7.0, amount = 1.0;
    for (int i = 0; i < ndLimit(3); i++) {
      float resolved = ndBand(rate * unit);
      if (resolved <= 0.0) break;
      vec4 k = noiseD(c);
      cracks = max(cracks, amount * resolved * ndLine(abs(k.x - .5), .012, length(k.yzw) * rate * unit));
      c = warp * c * 2.38 + 7.1;
      rate *= 2.38;
      amount *= .8;
    }
    col = mix(col, mix(stain, uColor, .3), clamp(halo, 0.0, 1.0) * .45);
    col = mix(col, stain, clamp(lines, 0.0, 1.0) * .4);
    col = mix(col, mix(uShadow, vec3(.30,.40,.50), .5), cracks * .3);
    spec = .12;
    rough = .55;
    result = saturation(col, .72) * .93;
  }

  if (uBiome == 7) {
    // A crystalline body photographed like rock: plateaus of large flat facets (each a slightly tilted plane
    // that catches the sun on its own), dark fracture seams, ordinary relief and craters. Facet tints differ only
    // a little; no emission, no rainbow faces. Sun glints come from the facet tilt and a smooth specular lobe.
    vec3 id;
    float body = broad;
    vec2 cell = cells(p * .5 + .3 * body, id);
    float seam = (cell.y - cell.x) / max(1.0, 1.5 * unit / .03);
    vec3 facet = vec3(hash(id + 1.3), hash(id + 2.9), hash(id + 4.1));
    vec3 col = mix(uShadow, uColor, .38 + .5 * smoothstep(.3, .7, body) + .25 * (h.x - .5));
    col = mix(col, mix(uColor, uAccent, .5), .12 * facet.y);
    col *= (.9 + .12 * facet.x) * (.8 + .2 * smoothstep(.0, .04, seam)) * (1.0 + .15 * crater.x);
    slope = (facet - .5) * .14 + .02 * toSphere * h.yzw + .45 * crater.yzw;
    spec = .35;
    rough = .38;
    result = saturation(col, .42);
  }

${magmaMaterial}

  // Rocky bodies: relief, dark plains and craters whose rims and floors shade from their slope.
  if (rocky) {
    float maria = smoothstep(.46 - broadSpread, .62 + broadSpread, broad);
    // Deserts keep fewer, softer craters under wind-blown streaks; airless rock keeps the full field.
    float cratering = uBiome == 4 ? .35 : 1.0;
    vec3 col = mix(uShadow, uColor, .4 + .75 * h.x);
    float grade = length(h.yzw);
    if (uBiome == 4) {
      float streaks = .5 + ndNoise(vec3(p.x * 2.0, p.y * 9.0, p.z * 2.0) + 3.0 * h.x, 9.0 * unit);
      col = mix(col, uAccent, .12 + .35 * smoothstep(.45, .7, h.x) + .12 * (streaks - .5));
      // Strata on the slopes and, close up, dune ripples on the flats.
      float flank = smoothstep(.9, 2.2, grade);
      float layers = 60.0 * h.x + 1.5 * noise(p * 1.3 + 5.0);
      col *= 1.0 + .045 * flank * sin(6.2832 * layers) * ndWave(6.2832 * 60.0 * grade * unit);
      vec3 wind = vec3(.80, .12, .59);
      float dune = 55.0 * dot(p, wind) + 4.0 * noise(p * 2.0 + 17.0);
      float dunes = ndWave(55.0 * unit * 1.3) * (1.0 - flank);
      col *= 1.0 + .05 * dunes * sin(dune);
      slope += dunes * .0007 * 55.0 * toSphere * cos(dune) * wind;
    }
    if (uBiome != 4) {
      col = mix(col, uAccent, .18 * smoothstep(.5, .75, h.x));
    }
    col = mix(col, uShadow * .9, maria * (uBiome == 4 ? .3 : .45)) * (1.0 + .25 * cratering * crater.x) * (1.0 + .12 * crest.x);
    slope += .03 * toSphere * h.yzw + .55 * cratering * crater.yzw + .0022 * toSphere * crest.yzw;
    spec = uBiome == 5 ? .12 : .04;
    rough = uBiome == 5 ? .5 : .8;
    result = saturation(col, .75);
  }
  return result;
}`

const naturalLibrary = (ground:string) => `
${ringSampling}
${ringLighting}
${ringPointLighting}
const float PI = 3.14159265;
const vec3 ringAxis = vec3(.25224,-.78641,.56384); // the default program's ring axis, normalized

vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

// Narkowicz's ACES fit, then display gamma.
vec3 toDisplay(vec3 c) {
  c = max(c, vec3(0.0));
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}

vec3 saturation(vec3 c, float amount) {
  return mix(vec3(dot(c, vec3(.2126,.7152,.0722))), c, amount);
}

// Distances to the nearest and second-nearest cell sites, and the nearest cell's lattice id. The loop bound
// reads a uniform so drivers keep one loop instead of unrolling 27 copies at every call (compile time).
vec2 cells(vec3 p, out vec3 id) {
  vec3 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  id = i;
  int count = 27 + min(uBiome, 0);
  for (int k = 0; k < count; k++) {
    vec3 o = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0, c = i + o;
    vec3 r = o + .1 + .8 * vec3(hash(c), hash(c + 17.3), hash(c - 31.7)) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = c; } else if (d < d2) d2 = d;
  }
  return sqrt(vec2(d1, d2));
}

// Sparse craters on a rotated lattice: a bowl below a raised rim, as height (scaled by size) and analytic slope.
// Craters under about two pixels fade out instead of turning into bright dots; a level whose largest crater is
// that small costs two compares.
vec4 craterOctave(vec3 n, vec3 offset, float frequency, float occupancy, mat3 turn) {
  float pixels = 1.0 / (frequency * ndArc); // one lattice cell, in pixels
  if (.25 * pixels < 1.2) return vec4(0.0);
  vec3 p = turn * n * frequency + offset;
  vec3 cell = floor(p), v = p - cell;
  if (hash(cell + 9.9) > occupancy) return vec4(0.0);
  vec3 jitter = vec3(hash(cell + 3.1), hash(cell + 21.7), hash(cell - 14.3));
  float radius = .08 + .17 * jitter.x * jitter.x;
  vec3 toSite = v - (.32 + .36 * jitter.zyx);
  float d = length(toSite), r = d / radius;
  if (r > 1.7) return vec4(0.0);
  float rim = exp(-(r - 1.0) * (r - 1.0) * 16.0);
  float g = (r < 1.0 ? .5 * (r * r - 1.0) : 0.0) + .18 * rim;
  float dg = (r < 1.0 ? r : 0.0) - 5.76 * rim * (r - 1.0);
  float fade = smoothstep(1.2, 3.5, radius * pixels);
  vec3 slope = transpose(turn) * (toSite / max(d, 1e-5)) * dg;
  return fade * vec4(g * min(1.0, 4.0 * radius), slope);
}

// Three levels as before, then two finer ones that only resolve close up; one loop, so one inlined copy, that
// stops at the first level too small to show.
const float craterRate[5] = float[5](4.5, 10.0, 22.0, 48.0, 105.0);
const float craterShift[5] = float[5](0.0, 3.7, -6.1, 8.3, -2.9);
const float craterWeight[5] = float[5](1.0, .8, .6, .45, .32);
vec4 craterField(vec3 n, vec3 offset, float scale) {
  float f = sqrt(scale);
  vec4 sum = vec4(0.0);
  mat3 turn = mat3(1.0);
  for (int i = 0; i < ndLimit(5); i++) {
    if (.25 / (craterRate[i] * f * ndArc) < 1.2) break;
    sum += craterWeight[i] * craterOctave(n, offset + craterShift[i], craterRate[i] * f, .7 - .05 * float(i), turn);
    turn = warp * turn;
  }
  return sum;
}

vec3 lavaRamp(float t) {
  vec3 hot = mix(vec3(1.0,.36,.05), toLinear(uAccent) * 1.4, smoothstep(.55, 1.0, t));
  return mix(vec3(.45,.03,.005), hot, smoothstep(.08, .6, t)) * t * 2.6;
}

${ground}
// Ring optical depth at radius r; sharp scales the fine ringlets (shadows use a softened profile).
float ringOpacity(float r, float sharp) {
  float x = (r - 1.18) / .74;
  float seed = uState.x * .37;
  // Ring radius per pixel, allowing for the ring plane's foreshortening; ringlets finer than that fade to their mean.
  float rpx = 1.5 / uDisc.z;
  float body = mix(.22, .95, smoothstep(.0, .32, x)) * (1.0 - .5 * smoothstep(.80, 1.0, x));
  float structure = .30 + .45 * (.5 + ndNoise(vec3(r * 31.0, seed, 1.0), 31.0 * rpx))
    + .35 * (.5 + sharp * ndNoise(vec3(r * 117.0, seed, 7.0), 117.0 * rpx))
    + .30 * sharp * ndNoise(vec3(r * 380.0, seed, 3.0), 380.0 * rpx)
    + .22 * sharp * ndNoise(vec3(r * 1100.0, seed, 5.0), 1100.0 * rpx);
  float gaps = smoothstep(.016, .028, abs(r - 1.54)) * (1.0 - .8 * (1.0 - smoothstep(.003, .008, abs(r - 1.80))));
  float aa = max(1.5 / uDisc.z, .003);
  float edge = smoothstep(1.18 - aa, 1.18 + aa, r) * (1.0 - smoothstep(1.92 - aa, 1.92 + aa, r));
  return clamp(body * structure * gaps * edge, 0.0, 1.0);
}

// Transmission of sunlight through the rings to a point on the unit sphere.
float ringShadow(vec3 s, vec3 light) {
  if (ocRingRange.x > 0.) {
    float direct = ocRingTransmission(s, ocView(vec3(0.,uPitch)), light, 1.5 / uDisc.z);
    return .07 + .93 * direct;
  }
  float k = dot(ringAxis, light);
  if (abs(k) < .002) return 1.0;
  float t = -dot(ringAxis, s) / k;
  if (t <= 0.0) return 1.0;
  return mix(1.0, exp(-1.5 * ringOpacity(length(s + t * light), .25) / abs(k)), .9);
}

vec4 naturalRings(vec2 p, vec3 light, float depth, float sphereCover, bool front) {
  if (ocRingRange.x > 0.) {
    // Intersect the perspective ray with the actual equatorial plane, including
    // when crossing the plane, looking along it, or inside the outer radius.
    vec3 axis = ocView(vec3(0.,uPitch));
    float mu = dot(axis,ocEye);
    if (abs(mu)<.00001) return vec4(0.);
    float offset = -dot(axis,ocNearest)/mu;
    if (front != (offset >= 0.) || (uLens.z>0. && offset>=ocAlong)) return vec4(0.);
    vec3 at = ocNearest + offset*ocEye;
    float radial = length(at);
    if (radial<ocRingRange.x || radial>ocRingRange.y) return vec4(0.);
    float texel = uLens.z>0. ? (ocAlong-offset)/uLens.z : 1./uDisc.z;
    float width = texel * length(at - axis * dot(ocEye,at)/mu) / radial;
    vec4 ring = ocRingLight(at,axis,ocEye,light,width,1.);
    if (ocPointLayers > 0. && ocPointCount > 0) ring.rgb += ocRingPointLight(at,axis,ocEye,width);
    if (front && offset < depth) ring.a *= 1. - sphereCover;
    return vec4(toDisplay(ring.rgb),1.)*ring.a;
  }
  float z = -dot(ringAxis.xy, p) / ringAxis.z;
  if ((front && z < 0.0) || (!front && z >= 0.0)) return vec4(0.0);
  vec3 q = vec3(p, z);
  float r = length(q);
  if (r < 1.17 || r > 1.93) return vec4(0.0);
  float tau = ringOpacity(r, 1.0);
  float alpha = 1.0 - exp(-1.2 * tau / max(abs(ringAxis.z), .1));
  float lightSide = dot(ringAxis, light);
  float illumination = abs(lightSide);
  // The unlit face shows light diffusing through thin parts.
  float lit = lightSide * ringAxis.z >= 0.0 ? .30 + .85 * illumination : (.10 + 1.1 * (1.0 - alpha)) * illumination;
  // Planetshine: the day side of the planet lights the rings a little, so the dark face is not a black hoop.
  float planetshine = .05 * (.5 + .5 * clamp(-dot(normalize(q), light), 0.0, 1.0)) * smoothstep(2.2, 1.2, r);
  float towardLight = dot(q, light);
  float shadow = towardLight < 0.0 ? smoothstep(.97, 1.03, length(q - towardLight * light)) : 1.0;
  float seed = uState.x * .37;
  vec3 tint = mix(mix(uColor, vec3(.80,.75,.66), .5), uAccent, .2 + .5 * noise(vec3(r * 23.0, seed, 9.0)));
  vec3 albedo = toLinear(saturation(tint, .62)) * (.8 + .4 * tau);
  float forward = pow(max(0.0, -light.z), 3.0) * alpha * (1.0 - alpha) * 2.0;
  vec3 col = albedo * (lit * shadow * 1.15 + forward * shadow + planetshine * (.4 + .6 * shadow)) + albedo * .012;
  if (ocPointLayers > 0. && ocPointCount > 0) col += albedo * 1.15 * ocPointLayerIrradiance(q, ringAxis);
  col = toDisplay(col);
  float cover = front && z < depth ? 1.0 - sphereCover : 1.0;
  return vec4(col, 1.0) * alpha * cover;
}
`

// The illustrative limb halo and lighting of the natural material (0.28–0.48). The physical variant (0.49,
// ./realism) replaces these two blocks; every other variant keeps them, so its source is the 0.48 source.
const illustrativeHalo = `  } else if (!star && atmosphere > 0.0 && r > .96 && r < 1.38) {
    // Limb atmosphere: brightest where sunlit, reddened near the terminator, a full ring when backlit.
    float edge = max(0.0, r - 1.0);
    // A real shell is a percent or two of the radius thick; giants show a faint, tight one.
    float reach = (.006 + .016 * atmosphere) * (uBiome == 6 ? .5 : 1.0);
    float density = exp(-edge / reach) * atmosphere * ocLimb;
    vec2 dir = p / max(r, .001);
    float sun = dot(vec3(dir, 0.0), light);
    float backlit = pow(max(0.0, -light.z), 2.0);
    float lit = smoothstep(-.35, .55, sun) + 1.4 * backlit * smoothstep(-.7, .2, sun);
    vec3 tint = mix(sky, sky * vec3(1.25,.75,.55), (1.0 - smoothstep(.0, .35, abs(sun))) * .6);
    vec3 airLight = tint * lit;
    // Point sources light the shell too (0.30), isotropically at its closest point to the ray.
    if (ocPointLayers > 0. && ocPointCount > 0) airLight += sky * ocPointFlux(ocNearest);
    vec3 halo = toDisplay(airLight * 1.3) * density;
    color = over(vec4(halo, max(halo.r, max(halo.g, halo.b)) * .9), color);
  }
`
const illustrativeLighting = (field: boolean) => `    if (!star) {
      vec3 normal = ocReliefNormal(n,slope,c,s);
      float facing = dot(view, light);
      float wrap = .04 + .10 * atmosphere + (uBiome == 6 ? .08 : uBiome == 1 ? .05 : .0);
      float diffuse = clamp((dot(normal, light) + wrap) / (1.0 + wrap), 0.0, 1.0)
        * smoothstep(-wrap, .5 * wrap + .03, facing);
      // Airless regolith and ice scatter closer to Lommel-Seeliger than Lambert: a lit hemisphere stays bright
      // toward the limb and the terminator stays sharp, as in lunar photographs. Relief still shades through mu0.
      float mu0 = max(dot(normal, light), 0.0);
      float lommel = min(2.0 * mu0 / (mu0 + max(muView, .05)), 1.25) * smoothstep(-.02, .06, facing);
      diffuse = mix(diffuse, lommel, .45 * (1.0 - smoothstep(.0, .12, atmosphere)) * (uBiome == 6 ? 0.0 : 1.0));
      vec3 sunColor = mix(vec3(1.0), mix(vec3(1.0,.6,.4), vec3(1.0), smoothstep(-.02, .32, facing)),
                          clamp(atmosphere * 1.6, 0.0, 1.0));
      vec3 base = toLinear(albedo);
      if (uBiome == 6) base *= mix(1.0, pow(max(muView, .0), .3), .45);
      // A dim fill keeps the night side readable against dark sky without flattening the terminator.
      lit = base * sunColor * diffuse * 1.1 + (base * .6 + vec3(.010,.012,.018)) * (.35 + .65 * muView) * (.06 + .04 * atmosphere);
      lit += vec3(.006,.008,.013) * (1.0 - diffuse) * (.5 + .5 * muView);
      // Specular: GGX on the relief normal, a calm normal for water.
      vec3 halfway = normalize(light + ocEye * 1.00001);
      vec3 glintNormal = normal, waveSlope = vec3(0.);
      ${field ? `if (ocFWave.w > 0.) {
        glintNormal = ocReliefNormal(n,slope-ocFWave.xyz,c,s);
        waveSlope = ocBodyToView(ocFWave.xyz,c,s) * ocFWave.w;
      }` : ''}
      vec3 specNormal = normalize(mix(glintNormal, view, water * .85) - waveSlope);
      float a2 = pow(max(rough, .05), 4.0);
      float nh = max(dot(specNormal, halfway), 0.0);
      float distribution = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
      float fresnel = mix(.04, .02, water) + .96 * pow(1.0 - clamp(dot(halfway,ocEye), 0.0, 1.0), 5.0);
      float nl = max(dot(specNormal, light), 0.0);
      float landGlint = spec * distribution * fresnel * .25 * nl;
      // Open water: a GGX lobe as wide as Cox & Munk's clean-sea slopes at 7 m/s (sigma^2 = .003 + .00512 U), or
      // wider where the field roughens it, with the Smith visibility and the sun's irradiance of the diffuse term
      // (white Lambert radiance 1.1), so the glint is a broad patch a few times brighter than the sea, not a point.
      float wa2 = max(${GLINT_ALPHA2.toFixed(6)}, pow(max(rough, .05), 4.0)), wq = nh * nh * (wa2 - 1.0) + 1.0;
      float nv = max(dot(specNormal, ocEye), 1e-3);
      float wv = .5 / (nl * sqrt(nv * nv * (1.0 - wa2) + wa2) + nv * sqrt(nl * nl * (1.0 - wa2) + wa2) + 1e-6);
      float waterGlint = 1.1 * wa2 / (wq * wq) * fresnel * wv * nl;
      lit += sunColor * mix(landGlint, waterGlint, water) * smoothstep(-.02, .1, facing);
      // Share of the ground a cloud deck or image covers, for point sources that light the layers (0.30).
      float cloudVeil = 0.;
      if (cloud > 0.0) {
        cloudVeil = cloud;
        float cloudLight = clamp((facing + .12) / 1.12, 0.0, 1.0) * smoothstep(-.12, .05, facing);
        // Billow relief: the deck's own slope brightens the sides that face the sun.
        vec3 ct = normalize(n - clamp(ndCloudSlope - n*dot(ndCloudSlope,n), vec3(-.3), vec3(.3)));
        vec3 cloudNormal = ocBodyToView(ct,c,s);
        cloudLight *= clamp(1.0 + 1.6 * dot(cloudNormal - view, light), .55, 1.35);
        // Thick cores are brightest; thin veils take a little of the sky's blue.
        vec3 cloudColor = toLinear(mix(vec3(.93), mix(uAccent, uColor, .3), .08 + .1 * (1.0 - cloud))) * (sunColor * cloudLight * 1.1 + .02);
        lit = mix(lit * (1.0 - .3 * cloud), cloudColor, cloud);
        ${field ? 'groundTransmission *= 1.-cloud;' : ''}
      }
      if (hasCloudImage>0.) {
        vec3 eyeLocal=ocBodyRay(ocWorld(ocEye),c,s);
        vec3 sunLocal=ocBodyRay(ocWorld(light),c,s);
        ${field ? 'float transmitted; lit=ocCloudFilmLayer(lit,cloudAt,eyeLocal,sunLocal,transmitted); groundTransmission*=transmitted; cloudVeil=1.-(1.-cloudVeil)*transmitted;' : `if (ocPointLayers > 0.) {float transmitted; lit=ocCloudFilmLayer(lit,cloudAt,eyeLocal,sunLocal,transmitted); cloudVeil=1.-(1.-cloudVeil)*transmitted;}
        else lit=ocCloudFilm(lit,cloudAt,eyeLocal,sunLocal);`}
      }
      // Aerial haze toward the limb, lit past the terminator by scattering.
      float haze = atmosphere * pow(1.0 - muView, 2.4) * .85;
      vec3 hazeLight = sky * sunColor * (1.2 * smoothstep(-.28, .55, facing) + .02);
      // With layers, the air over the ground scatters the point sources too, and the cloud tops reflect them.
      bool pointLayers = ocPointLayers > 0. && ocPointCount > 0;
      vec3 pointGround = vec3(0.);
      if (pointLayers) {
        hazeLight += sky * 1.2 * ocPointFlux(at);
        pointGround = mix(base * 1.1 * ocPointIrradiance(at, normal), vec3(.85 * 1.1) * ocPointIrradiance(at, view), clamp(cloudVeil, 0., 1.));
      }
      lit = mix(lit, hazeLight, clamp(haze, 0.0, 1.0));
      ${field ? 'groundTransmission *= 1.-clamp(haze,0.,1.);' : ''}
      if (uOptions.z > .5) lit *= ringShadow(at, light);
      // Attenuate reflected light. Keep thermal emission and force effects independent.
      if (ocCasterCount>0 && facing>-.1) lit *= .015+.985*ocVisibility(at);
      // Incandescent point lights (0.29): Lambert on the relief normal, white Lambert radiance 1.1 as for the sun.
      if (pointLayers) lit += pointGround * (1. - clamp(haze, 0.0, 1.0));
      else if (ocPointCount>0) lit += base * 1.1 * ocPointIrradiance(at, normal);
      // Crystal seams glow in the accent color; lava (biome or brush) uses the heat ramp.
      lit += uBiome == 7 && glow < .5 ? toLinear(uAccent) * glow * .9 : lavaRamp(glow);
    }
`
// The illustrative cloud deck and cloud film, also used by the physical variant without a `clouds` layer.
const illustrativeClouds = (field: boolean) => `      if (cloud > 0.0) {
        cloudVeil = cloud;
        float cloudLight = clamp((facing + .12) / 1.12, 0.0, 1.0) * smoothstep(-.12, .05, facing);
        // Billow relief: the deck's own slope brightens the sides that face the sun.
        vec3 ct = normalize(n - clamp(ndCloudSlope - n*dot(ndCloudSlope,n), vec3(-.3), vec3(.3)));
        vec3 cloudNormal = ocBodyToView(ct,c,s);
        cloudLight *= clamp(1.0 + 1.6 * dot(cloudNormal - view, light), .55, 1.35);
        // Thick cores are brightest; thin veils take a little of the sky's blue.
        vec3 cloudColor = toLinear(mix(vec3(.93), mix(uAccent, uColor, .3), .08 + .1 * (1.0 - cloud))) * (sunColor * cloudLight * 1.1 + .02);
        lit = mix(lit * (1.0 - .3 * cloud), cloudColor, cloud);
        ${field ? 'groundTransmission *= 1.-cloud;' : ''}
      }
      if (hasCloudImage>0.) {
        vec3 eyeLocal=ocBodyRay(ocWorld(ocEye),c,s);
        vec3 sunLocal=ocBodyRay(ocWorld(light),c,s);
        ${field ? 'float transmitted; lit=ocCloudFilmLayer(lit,cloudAt,eyeLocal,sunLocal,transmitted); groundTransmission*=transmitted; cloudVeil=1.-(1.-cloudVeil)*transmitted;' : `if (ocPointLayers > 0.) {float transmitted; lit=ocCloudFilmLayer(lit,cloudAt,eyeLocal,sunLocal,transmitted); cloudVeil=1.-(1.-cloudVeil)*transmitted;}
        else lit=ocCloudFilm(lit,cloudAt,eyeLocal,sunLocal);`}
      }
`

const naturalMain = (field:boolean, mapped:boolean, realism: number | null = null) => `
vec3 ocBodyRay(vec3 world,float c,float s){
  vec3 t=vec3(world.x,uPitch.x*world.y+uPitch.y*world.z,uPitch.x*world.z-uPitch.y*world.y);
  return vec3(c*t.x+s*t.z,t.y,c*t.z-s*t.x);
}
vec3 ocBodyToView(vec3 v, float c, float s) {
  vec3 q = vec3(c*v.x - s*v.z, v.y, c*v.z + s*v.x);
  q.yz = vec2(uPitch.x*q.y - uPitch.y*q.z, uPitch.y*q.y + uPitch.x*q.z);
  return ocView(q);
}
vec3 ocReliefNormal(vec3 n, vec3 slope, float c, float s) {
  return ocBodyToView(normalize(n - clamp(slope - n*dot(slope,n), vec3(-.45), vec3(.45))),c,s);
}
void main() {
  vec2 p = ocDiscPoint();
  float r = length(p);
  float px = 1.0 / uDisc.z;
  float c = cos(uState.y), s = sin(uState.y);
  // Tidal figure (0.30): intersect the ray with the ellipsoid in the unit-sphere space of its body-fixed matrix.
  // r and depth then describe that sphere, so coverage, the limb halo and the detail footprint follow the outline.
  vec3 figureUnit = vec3(0.);
  if (uTide > .5) {
    vec3 eu = uFigureInverse * ocBodyRay(ocWorld(ocEye),c,s);
    float stretch = inversesqrt(dot(eu,eu));
    eu *= stretch;
    vec3 ou = uFigureInverse * ocBodyRay(ocWorld(ocNearest),c,s);
    vec3 closest = ou - eu * dot(ou,eu);
    r = length(closest);
    // One screen pixel spans a different distance in the stretched space. A screen step δ (body axes, across the view)
    // moves r by g·δ with g = F⁻¹·closest/r (F⁻¹ symmetric, closest ⟂ the ray), so the pixel is |g across the view|.
    vec3 eb = normalize(ocBodyRay(ocWorld(ocEye),c,s));
    vec3 g = uFigureInverse * (closest / max(r, 1e-6));
    px = max(length(g - eb * dot(g, eb)), 1e-6) / uDisc.z;
    figureUnit = closest + eu * sqrt(max(0.,1.-r*r));
    ocFigureR2 = r*r;
  }
  float cover = 1.0 - smoothstep(1.0 - .7*px, 1.0 + .7*px, r);
  float depth = sqrt(max(0.0, 1.0 - dot(p,p)));
  if (uTide > .5) depth = sqrt(max(0.0, 1.0 - r*r));
  vec3 light = uLight;
  // Camera-space surface point (receiver radii) and its depth along the ray from the closest approach.
  vec3 at = ocNormal(depth);
  float depthView = depth;
  if (uTide > .5) {
    at = ocBodyToView(uFigure * figureUnit,c,s);
    ocFigureDir = normalize(at);
    depthView = dot(at - ocNearest, ocEye);
  }
  bool star = ${mapped ? 'false' : 'uEmissive > .5'};
  float atmosphere = uOptions.x;
  vec4 color = uOptions.z > .5 ? naturalRings(p, light, depthView, cover, false) : vec4(0.0);
  vec3 sky = toLinear(saturation(mix(uColor, uAccent, .5), .8));

  if (star && r > .96) {
    // Corona: a tight inner glow, a streaked middle and a broad faint halo, fading out by two radii.
    float edge = max(0.0, r - 1.0);
    vec2 dir = p / max(r, .001);
    float streaks = .6 + .4 * noise(vec3(dir * 3.2, edge * 1.5 + uState.x * .01));
    float g = .45 * exp(-edge * 16.0) + .4 * exp(-edge * 4.5) * streaks + .12 * exp(-edge * 1.7);
    g *= (1.0 - smoothstep(.75, 1.0, edge)) * ocLimb;
    vec3 glowColor = toDisplay(mix(toLinear(uColor), toLinear(uAccent), exp(-edge * 7.0)) * g * 1.5);
    color = over(vec4(glowColor, max(glowColor.r, max(glowColor.g, glowColor.b))), color);
${realism !== null ? realismHaloFor(realism) : illustrativeHalo}
  if (cover > .0) {
    vec3 view = ocNormal(depth);
    vec3 world = ocWorld(view);
    float muView = clamp(dot(view, ocEye), 0.0, 1.0);
    vec3 n = ocBodyRay(world,c,s);
    if (uTide > .5) {
      // Planetocentric direction for maps and material; the figure's normal for lighting.
      n = normalize(uFigure * figureUnit);
      view = ocBodyToView(normalize(uFigureInverse * figureUnit),c,s);
      muView = clamp(dot(view, ocEye), 0.0, 1.0);
    }
    if (${mapped ? '' : '!star && '}hasSurfaceImage + hasCloudImage + hasDiscRelief${realism !== null ? ' + ocRealism.z' : ''} > 0.) {
      // Image footprints for the colour, cloud and relief samplers from the analytic ray differential: valid in
      // this branch and across the date line, the poles and the limb. Field warps and cloud parallax reuse it.
      vec3 ex, ey;
      // depthView: on a tidal figure under a lens (0.32) the eye distance is measured in view space, not the figure's.
      ocViewFootprint(view, depthView, ex, ey);
      ocGlobeDx = ocBodyRay(ocWorld(ex),c,s);
      ocGlobeDy = ocBodyRay(ocWorld(ey),c,s);
    }
    vec3 slope = vec3(0.0);
    float spec = 0.0, rough = .8, glow = 0.0, water = 0.0, cloud = 0.0;
    // Use ray distance at this fragment. The centre depth goes to zero at the horizon.
    float localScale = uLens.z>0. ? uLens.z / max(.00001,ocAlong-depthView) : uDisc.z;
    ndSetFootprint(localScale, depth);
    vec3 sampleAt = ${field ? 'ocFieldWarp(n)' : 'n'};
    vec3 cloudAt = ${field ? 'ocFieldCloud(n)' : 'n'};
    vec3 albedo = ${mapped ? 'uColor' : 'star ? uColor : naturalMaterial(sampleAt, cloudAt, uState.z, slope, spec, rough, glow, water, cloud)'};
    if (!star) {
      float observed=ocSurface(sampleAt,albedo,slope,spec,water,glow);
      // Use the same water/ground mask for colour, specularity and roughness.
      // A fully observed ocean must not glint at a fictitious coastline under the image.
      rough = mix(rough, mix(.8, .2, water), observed);
      cloud *= 1.0-max(observed,hasCloudImage);
      if (hasDiscRelief > 0.) {
        // RG8 stores east/north rise over run. Rotate this tangent vector with
        // the surface, never with the light or the screen-space camera rig.
        vec2 rise=(discReliefSample(sampleAt).rg*255.-128.)/254.;
        vec3 east=vec3(sampleAt.z,0.,-sampleAt.x)/max(length(sampleAt.xz),1e-6);
        slope=east*rise.x+cross(sampleAt,east)*rise.y;
      }
      ${field ? 'ocFieldSurface(n, water, albedo, slope, spec, rough);' : ''}
    }
${strokeComposite.replace('water *= 1.0 - layer.a;', 'water *= 1.0 - layer.a;\n      cloud *= 1.0 - .7 * layer.a;')}
    vec3 lit;
    ${field ? 'float groundTransmission = ocFGroundTransmission(water);' : ''}
    if (star) {
      // Limb-darkened photosphere with granulation, a few spots, and painted strokes as emitted color.
      float mu = muView;
      // Granules fade to their mean below about two pixels (and skip the cell search); close up, finer
      // intergranular lanes and penumbral filaments around the spots appear.
      float grainUnit = 15.0 * uState.w * ndArc;
      float grainWeight = ndBand(.7 * grainUnit), granulation = .55;
      if (grainWeight > 0.0) {
        vec3 id;
        vec2 grain = cells(sampleAt * (15.0 * uState.w) + vec3(uState.x * .02), id);
        float cell = smoothstep(.0, .45 + grainUnit, grain.y - grain.x) * (.85 + .15 * sin(uState.z * .5 + hash(id) * 6.28));
        granulation = mix(.55, cell, grainWeight);
      }
      granulation += .35 * ndNoise(sampleAt * (42.0 * uState.w) + vec3(uState.x * .05), 2.8 * grainUnit);
      float spotField = ndFbm(sampleAt * (2.6 * uState.w) + vec3(uState.x * .03) + 40.0, 2.6 * uState.w * ndArc, 4);
      float spots = ndStep(.70, .76, spotField) * (1.0 - smoothstep(.45, .7, abs(n.y)));
      float penumbra = ndStep(.64, .71, spotField) * (1.0 - spots) * (1.0 - smoothstep(.45, .7, abs(n.y)));
      float filaments = .5 + ndNoise(sampleAt * (60.0 * uState.w) + 9.0, 60.0 * uState.w * ndArc);
      granulation -= penumbra * (.5 + .9 * filaments);
      vec3 photosphere = mix(toLinear(uShadow), mix(toLinear(uColor), toLinear(uAccent), smoothstep(.25, .95, mu)),
                             smoothstep(.0, .3, mu));
      float intensity = (1.0 - .58 * (1.0 - mu) - .12 * (1.0 - mu) * (1.0 - mu)) * (.9 + .16 * granulation)
        * (1.0 - .75 * spots);
      lit = photosphere * intensity * 2.6;
      float painted = clamp(length(albedo - uColor) * 3.0, 0.0, 1.0);
      lit = mix(lit, toLinear(albedo) * 2.0 * intensity, painted * .8) + lavaRamp(glow);
    }
${realism !== null ? realismLightingFor(field, illustrativeClouds(field), realism) : illustrativeLighting(field)}    ${field ? 'ocFTransmittedLight(n, groundTransmission, lit);' : ''}
    color = over(vec4(toDisplay(lit) * cover, cover), color);
  }

  if (uOptions.z > .5) color = over(naturalRings(p, light, depthView, cover, true), color);
  fragColor = ocBreakShell(color,p,star) * uOptions.y;
}
`

const litFragment = (strokes: boolean, field: boolean, mapped: boolean, waterMask: boolean, ground: string, realism: number | null = null) =>
  discHeader(strokes, 'uniform float uEmissive;\nuniform vec2 uPitch;\nuniform mat3 uFigure, uFigureInverse;\nuniform float uTide;\n') + discNoiseFor(waterMask) + cloudImageGLSL + eclipseGLSL + pointLightGLSL + globeSampler('discRelief') + (realism !== null ? realismHeaderFor(realism) : '') + naturalDetail + naturalLibrary(ground) + (field ? forceFieldShader : '') + naturalMain(field,mapped,realism)

/**
 * Full material or the opaque image path. Neither includes the preview's material code. `realism`: the physical
 * variant's features (`REALISM_FEATURES`, 0.50), or `true` for all of them (the 0.49 physical variant).
 */
export const naturalFragment = (strokes: boolean, field = false, mapped = false, waterMask = false, realism: boolean | number = false) =>
  litFragment(strokes, field, mapped, waterMask, mapped ? '' : naturalGround, realism === true ? REALISM_ALL : realism === false ? null : realism)

/** A single interim program per stroke mode. Same illumination, map coordinates and pen as the final view. */
export const naturalPreviewFragment = (strokes: boolean, field = false) =>
  litFragment(strokes, field, false, false, previewGround)
