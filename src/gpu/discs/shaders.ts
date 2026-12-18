import {GLOBE_EXPLICIT_FOOTPRINT} from '../globeSampler'
import {surfaceImageGLSL} from '../surfaceImage'
import {discFootprint} from './footprint'
import {lensShader} from './lens'
import {fractureShader} from './fracture'
import {waterMaskGLSL} from './waterMask'

export const discVertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);
}`

/**
 * Stroke compositing shared by the disc and bake shaders. Strokes fold into a premultiplied layer (albedo and
 * coverage), a material triple (premultiplied specular, glow scale, glow floor) and an additive body-fixed slope,
 * so a baked prefix followed by live strokes equals evaluating every stroke in order.
 */
export const strokeLayers = `uniform int uStrokeCount;
uniform vec4 uStrokeShape[32]; // body-fixed center vector, edge cosine
uniform vec4 uStrokeColor[32]; // color, strength
uniform int uStrokeMode[32];

void applyStrokes(vec3 n, inout vec4 layer, inout vec3 material, inout vec3 slope) {
  for (int i = 0; i < 32; i++) {
    if (i >= uStrokeCount) break;
    vec4 shape = uStrokeShape[i];
    float extent = (1.0-shape.w)*.53;
    float hitT = clamp((dot(n,shape.xyz)-shape.w) / extent,.0,1.0);
    float hit = hitT*hitT*(3.0-2.0*hitT);
    float amount = hit * uStrokeColor[i].a;
    if (amount <= .0) continue;
    int mode = uStrokeMode[i];
    float relief = mode == 0 ? .083 : mode == 1 ? -.105 : .028;
    vec3 tangent = shape.xyz - n * dot(n,shape.xyz);
    slope += relief * uStrokeColor[i].a * (6.0 * hitT * (1.0-hitT) / extent) * tangent;
    // Raise and lower modify the lit relief and add a subtle tint to the changed ground.
    float mask = mode <= 1 ? amount * .44 : amount;
    vec3 pigment = uStrokeColor[i].rgb;
    if (mode == 3) pigment = mix(pigment, vec3(.77,.92,1.0),.4);
    layer = vec4(layer.rgb * (1.0 - mask) + pigment * mask, layer.a * (1.0 - mask) + mask);
    material.x = material.x * (1.0 - mask) + (mode == 3 ? .7 : .21) * mask;
    if (mode == 4) material.z = max(material.z, .75 * amount);
    else material.yz *= 1.0 - mask * .85;
  }
}`

/** Version, precision, the uniforms every disc variant shares, optional stroke uniforms and the output. */
export const discHeader = (strokes: boolean, extra = '') => `#version 300 es
${strokes ? '#define DISC_STROKES 1' : ''}
precision highp float;
precision highp int;

uniform vec3 uDisc; // center in GL pixels and radius
uniform vec4 uState; // seed, angle, time, texture scale
uniform vec3 uColor, uAccent, uShadow, uLight;
uniform vec3 uOptions; // atmosphere, opacity, rings
uniform int uBiome;
${extra}#ifdef DISC_STROKES
uniform int uStrokeBaked;
uniform sampler2D uBakeLayer, uBakeMaterial, uBakeSlope; // equirectangular, column 0 at longitude -180
uniform vec3 uSlopeCode; // scale, offset and clamp of the stored slope
${strokeLayers}
#endif
out vec4 fragColor;
`

/**
 * Value noise, its slope, fractal terrain and craters, shared by the default and natural materials. With `waterMask`
 * the observed image's open water comes from the `surfaceWater` mask instead of its colour (docs/disc-water-mask.md);
 * without it the source is exactly `discNoise`.
 */
export const discNoiseFor = (waterMask: boolean) => `
// Globe samplers run inside the coverage branch: they read the footprint set by ocViewFootprint, not screen derivatives.
${GLOBE_EXPLICIT_FOOTPRINT}${surfaceImageGLSL}${waterMask ? waterMaskGLSL : ''}
// A colour atlas overrides the procedural ground. Missing samples keep the underlying material.
float ocSurface(vec3 n,inout vec3 albedo,inout vec3 slope,inout float spec,inout float water,inout float glow) {
  if (hasSurfaceImage <= 0.0) return 0.0;
  vec4 surface = surfaceImageSample(n);
  vec3 srgb = pow(max(vec3(0.),surface.rgb),vec3(1.0/2.2));
  float a = surface.a;
  albedo = mix(albedo,srgb,a);
  slope *= 1.0-a;
  float ocean = ${waterMask ? 'surfaceWaterSample(n)' : 'uBiome == 0 && srgb.b > max(srgb.r*1.3,srgb.g*.92) ? 1.0 : 0.0'};
  water = mix(water,ocean,a);
  spec = mix(spec,.035+.57*ocean,a);
  glow *= 1.0-a;
  return a;
}

float hash(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 a = mix(vec2(hash(i), hash(i + vec3(0,0,1))),
               vec2(hash(i+vec3(1,0,0)), hash(i+vec3(1,0,1))), f.x);
  vec2 b = mix(vec2(hash(i+vec3(0,1,0)), hash(i+vec3(0,1,1))),
               vec2(hash(i+vec3(1,1,0)), hash(i+vec3(1,1,1))), f.x);
  vec2 c = mix(a, b, f.y);
  return mix(c.x, c.y, f.z);
}

vec3 noiseSlope(vec3 p) {
  vec3 i = floor(p), x = fract(p);
  vec3 f = x*x*(3.0-2.0*x);
  vec3 df = 6.0*x*(1.0-x);
  vec4 a = vec4(hash(i),hash(i+vec3(0,1,0)),hash(i+vec3(0,0,1)),hash(i+vec3(0,1,1)));
  vec4 b = vec4(hash(i+vec3(1,0,0)),hash(i+vec3(1,1,0)),hash(i+vec3(1,0,1)),hash(i+vec3(1,1,1)));
  vec4 v = mix(a,b,f.x), d = b-a;
  return df * vec3(
    mix(mix(d.x,d.y,f.y),mix(d.z,d.w,f.y),f.z),
    mix(v.y-v.x,v.w-v.z,f.z),
    mix(v.z,v.w,f.y)-mix(v.x,v.y,f.y));
}

const mat3 warp = mat3(.0,.8,.6, -.8,.36,-.48, -.6,-.48,.64);

float terrain(vec3 p, float detail) {
  float value = .56 * noise(p);
  p = warp * p * 2.03 + 11.3;
  value += .27 * noise(p);
  p = warp * p * 2.07 + 8.7;
  value += .12 * noise(p);
  if (detail > .2) {
    p = warp * p * 2.11 + 4.9;
    value += .065 * noise(p) * min(detail, 1.0);
    value += .030 * noise(warp * p * 2.03 - 18.1) * clamp(detail - 1.0, 0.0, 1.0);
  }
  return value;
}

// Crater depressions with raised rims; the random site for a cell stays inside it.
float craters(vec3 d, vec3 offset, float frequency) {
  vec3 p = d * frequency + offset;
  vec3 cell = floor(p);
  vec3 v = p - cell;
  vec3 radiusSeed = vec3(hash(cell), hash(cell + 21.7), hash(cell - 14.3));
  vec3 site = .35 + .3 * radiusSeed;
  float r = length(v - site) / (.16 + .14 * hash(cell + 7.1));
  return (smoothstep(.0, .83, r) - 1.0) * .14
    + smoothstep(.66, .94, r) * (1.0-smoothstep(.96, 1.16, r)) * .075;
}

${lensShader}
${discFootprint}
${fractureShader}
vec4 over(vec4 a, vec4 b) {
  return a + b * (1.0 - a.a);
}
`

export const discNoise = discNoiseFor(false)

/** Composites baked and live strokes over `albedo`, `spec`, `water`, `glow` and `slope` at body-fixed `n`. */
export const strokeComposite = `#ifdef DISC_STROKES
    // Baked history first, then the newest strokes, composited as one premultiplied layer.
    if (uStrokeBaked > 0 || uStrokeCount > 0) {
      vec4 layer = vec4(0.0);
      vec3 strokeMaterial = vec3(0.0, 1.0, 0.0);
      if (uStrokeBaked > 0) {
        vec2 uv = vec2(atan(n.x, n.z) * .15915494 + .5, asin(clamp(n.y, -1.0, 1.0)) * .31830989 + .5);
        layer = textureLod(uBakeLayer, uv, 0.0);
        strokeMaterial = textureLod(uBakeMaterial, uv, 0.0).xyz;
        slope += (textureLod(uBakeSlope, uv, 0.0).xyz - uSlopeCode.y) / uSlopeCode.x;
      }
      applyStrokes(n, layer, strokeMaterial, slope);
      albedo = albedo * (1.0 - layer.a) + layer.rgb;
      spec = spec * (1.0 - layer.a) + strokeMaterial.x;
      water *= 1.0 - layer.a;
      glow = max(glow * strokeMaterial.y, strokeMaterial.z);
    }
#endif
`

const defaultBody = `
vec3 material(vec3 n, float clock, out float bump, out float spec, out float glow, out float water) {
  float scale = uState.w;
  vec3 offset = vec3(uState.x) * vec3(.021,.031,.017);
  float detail = clamp((uDisc.z / max(1.0,scale) - 20.0) / 42.0, 0.0, 2.0);
  vec3 p = n * (3.3 * scale) + offset;
  float fold = noise(p * 1.7 + 8.0);
  float height = terrain(p + .52 * (fold - .5), detail);
  float micro = noise(p * 19.0 - 27.0);
  float fine = noise(p * 39.0 + 14.0);
  float mountain = max(0.0, height - .48);
  float polar = abs(n.y);
  float vein = abs(noise(p * 3.8 + vec3(fold * 1.55, -.4, 1.8)) - .5);
  vec3 col = mix(uShadow, uColor, .27 + .9 * height);
  bump = height * .19;
  spec = .12;
  glow = 0.0;
  water = 0.0;

  if (uBiome == 6) {
    float turbulence = terrain(n * (5.0 * scale) + offset + vec3(sin(clock*.32), 0, cos(clock*.32)) * .16, detail);
    float jet = n.y * (13.5 + scale * 2.4) + 3.5 * (turbulence - .5);
    float band = .5 + .5 * sin(jet * 6.28319 + .7 * sin(jet * 2.1));
    float wisps = .5 + .5 * sin(jet * 17.3 + 2.5 * micro);
    vec3 stormAt = normalize(vec3(.54,-.29,.79));
    float vortex = length((n - stormAt) * vec3(1.0, 2.0, 1.0));
    float eye = 1.0 - smoothstep(.08, .40, vortex);
    float swirl = .5 + .5 * sin(vortex * 56.0 - 3.0 * turbulence - .12 * clock);
    band = mix(band, swirl, eye * .9);
    bump = (band + .25 * wisps) * .023;
    spec = .09;
    return mix(mix(uShadow, uColor, .52 + .34 * band), uAccent,
                .18 * wisps + .26 * eye + .19 * smoothstep(.43,.78,turbulence));
  }

  if (uBiome == 0 || uBiome == 3) {
    float shore = .39 + (uBiome == 0 ? .10 : .018);
    water = 1.0 - smoothstep(shore - .007, shore + .008, height);
    float sand = 1.0 - smoothstep(shore + .009, shore + .034, height);
    vec3 sea = mix(uShadow * .62, uColor * .70 + vec3(.02,.055,.095),
                   .23 + .77 * smoothstep(shore - .19, shore, height));
    vec3 vegetation = mix(uShadow * 1.20 + vec3(.025,.12,.035), uColor + vec3(.08,.12,.01), .27 + height * .62);
    if (uBiome == 0) {
      vegetation = mix(uAccent * vec3(.55,.69,.39), uAccent, .4 + .55 * smoothstep(.5,.72,height));
    }
    vec3 land = mix(vegetation * (.84 + .24 * micro), mix(uAccent, vec3(.66,.54,.30),.37), sand * .48);
    float snow = smoothstep(.77, .93, polar + .64 * mountain + .10 * (fold - .5));
    col = mix(mix(land, sea, water), mix(uAccent, vec3(.88,.95,1.0),.7), snow);
    bump = mix(height * .22 + fine * .014, .012 + .004 * fine, water);
    spec = mix(.12, .9, water * (1.0 - snow));
    return col;
  }

  if (uBiome == 1 || uBiome == 7) {
    float crack = 1.0 - smoothstep(.007, .038, vein);
    float frost = smoothstep(.30, .67, height + .21 * polar);
    float facet = smoothstep(.36,.45, noise(p * 5.2));
    col = mix(mix(uShadow, uColor, .30 + .64 * frost), uAccent, .53 * frost + .23 * facet);
    col = mix(col, uShadow * .52, crack * (uBiome == 1 ? .60 : .24));
    bump += .039 * micro - .069 * crack + .024 * facet;
    spec = .38 + .35 * facet;
    glow = uBiome == 7 ? crack * (.10 + .32 * facet) : .0;
    return col;
  }

  if (uBiome == 2) {
    float molten = 1.0 - smoothstep(.01, .064, vein + .024 * (micro - .5));
    float ember = .76 + .24 * sin(clock * 1.6 + fold * 18.0);
    col = mix(mix(uShadow * .70, uColor *.56, height), uAccent, molten * .72);
    glow = pow(molten, 2.6) * ember;
    bump += .045 * micro - .09 * molten;
    spec = .30;
    return col;
  }

  float erosion = craters(n, offset, 8.2 * sqrt(scale))
    + (detail > .4 ? .50 * craters(n, offset + 6.3, 17.0 * sqrt(scale)) : .0);
  bump += erosion;
  if (uBiome == 4) {
    float dunes = sin(34.0 * p.x + 11.0 * fold + 9.0 * p.y) * .055;
    col = mix(col, uAccent, .17 + .45 * smoothstep(.40,.71,height));
    return col * (.91 + .16 * micro + dunes + erosion * 1.9);
  }
  float striation = .5 + .5 * sin(68.0 * p.y + 7.0 * fold + 33.0 * p.z);
  spec = .55 + .34 * striation;
  return mix(col * (.78 + .32 * micro + erosion * 1.8), uAccent, .22 * striation + .18 * fine);
}

vec4 rings(vec2 p, vec3 light, float depth, float sphereCover, bool front) {
  vec3 axis = normalize(vec3(.17,-.53,.38));
  float z = -dot(axis.xy, p) / axis.z;
  if ((front && z < 0.0) || (!front && z >= 0.0)) return vec4(0.0);
  vec3 q = vec3(p,z);
  float r = length(q);
  float aa = max(1.5 / uDisc.z, .003);
  float edge = smoothstep(1.18 - aa, 1.18 + aa, r) * (1.0 - smoothstep(1.92-aa,1.92+aa,r));
  if (edge <= .0) return vec4(0.0);
  float gap = smoothstep(.022,.033,abs(r-1.54)) * smoothstep(.009,.018,abs(r-1.69));
  float density = .49 + .24 * sin(r * 55.0) + .10 * sin(r * 119.0) + .07 * sin(r * 221.0);
  float lit = clamp(abs(dot(axis,light)) + .28, .0, 1.0);
  float towardLight = dot(q, light);
  float penumbra = smoothstep(.95,1.08,length(q-towardLight*light));
  float shadow = mix(.37+.63*penumbra,1.0,smoothstep(-.10,.0,towardLight));
  float cover = front && z < depth ? 1.0 - sphereCover : 1.0;
  float a = edge * gap * density * cover * .77;
  vec3 ringColor = mix(mix(uColor, vec3(.75,.67,.50), .42), uAccent, .3 + .22 * sin(r * 33.0));
  return vec4(ringColor * a * (.43 + .57 * lit) * shadow, a);
}

void main() {
  vec2 p = ocDiscPoint();
  float r = length(p);
  float px = 1.0 / uDisc.z;
  float cover = 1.0 - smoothstep(1.0 - .7*px, 1.0 + .7*px, r);
  float depth = sqrt(max(0.0, 1.0 - dot(p,p)));
  vec4 color = uOptions.z > .5 ? rings(p, uLight, depth, cover, false) : vec4(0.0);

  if (uOptions.x > 0.0 && r > .92 && r < 1.38) {
    float edge = max(0.0,r-1.0);
    float reach = .010 + .038 * uOptions.x;
    float sky = exp(-edge / reach) * (1.0-smoothstep(1.03,1.22,r)) * uOptions.x * .85;
    vec3 direction = vec3(p / max(r,.001), .04);
    sky *= (.21 + .79 * smoothstep(-.35,.67,dot(direction,uLight))) * ocLimb;
    vec3 skyColor = mix(uColor, uAccent, .44) * .78 + vec3(.045,.070,.13);
    color = over(vec4(skyColor * sky, sky), color);
  }

  if (cover > .0) {
    vec3 view = ocWorld(ocNormal(depth));
    float c = cos(uState.y), s = sin(uState.y);
    vec3 n = vec3(c*view.x + s*view.z, view.y, c*view.z - s*view.x);
    float bump, spec, glow, water;
    vec3 albedo = material(n, uState.z, bump, spec, glow, water);
    vec3 slope = vec3(0.0);
    if (uDisc.z >= 22.0) {
      vec3 detailPoint = n * (17.0 * uState.w) + vec3(uState.x * .028, 7.1, 3.7);
      slope = noiseSlope(detailPoint) * (.032 + .18*bump) * (1.0-.87*water);
    }
    if (hasSurfaceImage > 0.0) {
      vec3 ex, ey;
      ocViewFootprint(ocNormal(depth), depth, ex, ey);
      ex = ocWorld(ex); ey = ocWorld(ey);
      ocGlobeDx = vec3(c*ex.x + s*ex.z, ex.y, c*ex.z - s*ex.x);
      ocGlobeDy = vec3(c*ey.x + s*ey.z, ey.y, c*ey.z - s*ey.x);
    }
    ocSurface(n,albedo,slope,spec,water,glow);
${strokeComposite}    vec3 terrainNormal = normalize(n - clamp(slope - n*dot(slope,n), vec3(-.4), vec3(.4)));
    vec3 normal = vec3(c*terrainNormal.x-s*terrainNormal.z,terrainNormal.y,
                       c*terrainNormal.z+s*terrainNormal.x);
    normal = ocView(normal);
    float diffuse = dot(normal,uLight);
    float day = smoothstep(-.16,.93,diffuse);
    float limb = pow(1.0 - (uLens.z>0.?depth:max(0.0,view.z)), 2.35);
    float glint = pow(max(0.0, dot(normal,normalize(uLight+ocEye*1.001))), mix(23.0,75.0,water));
    vec3 lit = albedo * (.23 + .82 * day) + .06 * uShadow * (1.0 - day);
    lit += vec3(.80,.91,1.0) * glint * spec * (.26+.30*water) * day;
    lit += glow * mix(vec3(.8,.19,.035), uAccent, .60);
    lit = mix(lit, mix(uColor,uAccent,.38) + vec3(.045,.06,.10),
      limb * uOptions.x * (.16 + .33 * smoothstep(-.4,.6,diffuse)));
    color = over(vec4(clamp(lit,.0,1.0) * cover, cover), color);
  }

  if (uOptions.z > .5) color = over(rings(p, uLight, depth, cover, true), color);
  fragColor = ocBreakShell(color,p,false) * uOptions.y;
}
`

/** The disc shader. Without `strokes` it has no stroke uniforms or branches, for discs that carry none. */
export const discFragment = (strokes: boolean, waterMask = false) => discHeader(strokes) + discNoiseFor(waterMask) + defaultBody

/** Folds one pass of strokes into the stored history over a scissored region of the equirectangular texture. */
export const bakeFragment = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uPrevLayer, uPrevMaterial, uPrevSlope;
uniform vec3 uSlopeCode; // scale, offset and clamp of the stored slope
${strokeLayers}
layout(location = 0) out vec4 outLayer;
layout(location = 1) out vec4 outMaterial;
layout(location = 2) out vec4 outSlope;

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uPrevLayer, 0));
  float lon = (uv.x - .5) * 6.2831853, lat = (uv.y - .5) * 3.1415927;
  vec3 n = vec3(sin(lon) * cos(lat), sin(lat), cos(lon) * cos(lat));
  vec4 layer = texelFetch(uPrevLayer, texel, 0);
  vec3 material = texelFetch(uPrevMaterial, texel, 0).xyz;
  vec3 slope = (texelFetch(uPrevSlope, texel, 0).xyz - uSlopeCode.y) / uSlopeCode.x;
  applyStrokes(n, layer, material, slope);
  outLayer = layer;
  outMaterial = vec4(material, 1.0);
  outSlope = vec4(clamp(slope, -uSlopeCode.z, uSlopeCode.z) * uSlopeCode.x + uSlopeCode.y, 1.0);
}
`
