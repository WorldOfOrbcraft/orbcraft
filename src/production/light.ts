// The one source of the production look: sun, ambient, rim, ocean glint and the space backdrop with its integer star
// hash. Every backend reads these numbers: the WebGL2 preview and the WebGPU renderer take the GLSL and WGSL written
// here from the same table, and the Rust raster (`native/compute/raster.rs`) mirrors `lightContract` (the production line
// aligns it; `tests/unit/gpu-light-0230.spec.ts` pins the values). Colours are sRGB channel values 0 … 255.

/** Lighting constants. Directions are in the view frame: x right, y up, z towards the camera. */
export const light = /* @__PURE__ */ Object.freeze({
  sun: /* @__PURE__ */ Object.freeze([-0.68, 0.44, 0.586] as const),
  /** Shade = ambient + diffuse · √max(0, n · sun). */
  ambient: 0.13,
  diffuse: 1.03,
  /** Rim = (1 − depth)^power · (base + sun · lambert), times the rim colour; depth is the view z over the extent. */
  rim: /* @__PURE__ */ Object.freeze({color: /* @__PURE__ */ Object.freeze([85, 149, 218] as const), power: 3, base: 0.13, sun: 0.87}),
  /** Specular glint on water (blue > 1.5 · red): gain · max(0, n · direction)^power, added to all channels. */
  glint: /* @__PURE__ */ Object.freeze({direction: /* @__PURE__ */ Object.freeze([-0.382, 0.247, 0.89] as const), power: 60, gain: 90, water: 1.5}),
})

/** The space backdrop: base colour, limb glow and a star where the integer hash of the pixel falls below a threshold. */
export const space = /* @__PURE__ */ Object.freeze({
  base: /* @__PURE__ */ Object.freeze([3, 7, 17] as const),
  glow: /* @__PURE__ */ Object.freeze([10, 32, 64] as const),
  /** glow = 1 / (1 + falloff · |u² + v² − 1|), u and v in planet radii from the frame centre. */
  falloff: 18,
  /** A star of brightness base + (hash & mask) when hash < threshold, about one pixel in 660. */
  star: /* @__PURE__ */ Object.freeze({threshold: 6500000, base: 35, mask: 127}),
  /** The two multipliers of the 32-bit integer hash (lowbias32). */
  hash: /* @__PURE__ */ Object.freeze([0x7feb352d, 0x846ca68b] as const),
})

/** Everything above as plain numbers, the table the Rust raster mirrors. */
export const lightContract = /* @__PURE__ */ Object.freeze({light, space})

/** The star hash of pixel `index` (row-major, top-left origin) for `seed`, as every backend computes it. */
export function starHash(seed: number, index: number): number {
  let h = (seed ^ index) >>> 0
  h = Math.imul(h ^ (h >>> 16), space.hash[0]) >>> 0
  h = Math.imul(h ^ (h >>> 15), space.hash[1]) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** The backdrop colour of pixel (x, y) in a w × h frame with a planet of `radius` pixels, channels 0 … 255 unrounded. */
export function spaceColor(seed: number, x: number, y: number, w: number, h: number, radius: number, out: number[] = [0, 0, 0]) {
  const u = (x - w * 0.5) / radius, v = (y - h * 0.5) / radius
  const glow = 1 / (1 + space.falloff * Math.abs(u * u + v * v - 1))
  const s = starHash(seed, x + y * w), star = s < space.star.threshold ? space.star.base + (s & space.star.mask) : 0
  for (let c = 0; c < 3; c++) out[c] = space.base[c] + star + glow * space.glow[c]
  return out
}

/**
 * The lit colour of a surface point, channels 0 … 255 unrounded: `n` the unit normal in the view frame, `rgb` the
 * albedo 0 … 255, `depth` the view z over the extent (1 at the nearest point of the sphere).
 */
export function shade(nx: number, ny: number, nz: number, r: number, g: number, b: number, depth: number, out: number[] = [0, 0, 0]) {
  const sun = Math.max(0, light.sun[0] * nx + light.sun[1] * ny + light.sun[2] * nz)
  const k = light.ambient + light.diffuse * Math.sqrt(sun)
  const rim = Math.max(0, 1 - depth) ** light.rim.power * (light.rim.base + light.rim.sun * sun)
  const d = light.glint.direction
  const glint = b > r * light.glint.water ? light.glint.gain * Math.max(0, d[0] * nx + d[1] * ny + d[2] * nz) ** light.glint.power : 0
  out[0] = r * k + rim * light.rim.color[0] + glint
  out[1] = g * k + rim * light.rim.color[1] + glint
  out[2] = b * k + rim * light.rim.color[2] + glint
  return out
}

const f = (v: number) => Number.isInteger(v) ? v.toFixed(1) : String(v)
const v3 = (type: string, v: readonly number[]) => `${type}(${v.map(f).join(',')})`
const u = (v: number) => `${v >>> 0}u`

/**
 * GLSL ES 3.00 of `vec3 orbcraftLight(vec3 n, vec3 color, float depth)` (colour 0 … 1 in, 0 … 1 out) and
 * `vec3 orbcraftSpace(vec2 p, vec3 viewport, uint seed)` (p in pixels from the top left, viewport = width, height,
 * planet radius; channels 0 … 1), plus `uint orbcraftStar(uint seed, uint index)`.
 */
// Pass the contract explicitly. The library minifier folds a zero-argument factory into its template
// and drops the mark, so a bundle kept both shaders for any import of this module.
function makeGlslLight({light, space}: typeof lightContract): string {return `uint orbcraftStar(uint seed,uint index){
uint h=seed^index;h=(h^(h>>16))*${u(space.hash[0])};h=(h^(h>>15))*${u(space.hash[1])};return h^(h>>16);}
vec3 orbcraftLight(vec3 n,vec3 color,float depth){
float sun=max(0.,dot(n,${v3('vec3', light.sun)}));
float rim=pow(max(0.,1.-depth),${f(light.rim.power)})*(${f(light.rim.base)}+${f(light.rim.sun)}*sun);
float glint=color.b>color.r*${f(light.glint.water)}?${f(light.glint.gain)}*pow(max(0.,dot(n,${v3('vec3', light.glint.direction)})),${f(light.glint.power)}):0.;
return color*(${f(light.ambient)}+${f(light.diffuse)}*sqrt(sun))+(rim*${v3('vec3', light.rim.color)}+glint)/255.;}
vec3 orbcraftSpace(vec2 p,vec3 viewport,uint seed){
vec2 uv=(p-.5*viewport.xy)/viewport.z;
float glow=1./(1.+${f(space.falloff)}*abs(dot(uv,uv)-1.));
uint h=orbcraftStar(seed,uint(p.x)+uint(p.y)*uint(viewport.x));
float star=h<${u(space.star.threshold)}?${f(space.star.base)}+float(h&${u(space.star.mask)}):0.;
return (${v3('vec3', space.base)}+star+glow*${v3('vec3', space.glow)})/255.;}
`}
export const glslLight: string = /* @__PURE__ */ makeGlslLight(lightContract)

/** The same three functions in WGSL: `orbcraftLight`, `orbcraftSpace`, `orbcraftStar`, with the same units. */
function makeWgslLight({light, space}: typeof lightContract): string {return `fn orbcraftStar(seed:u32,index:u32)->u32{
var h=seed^index;h=(h^(h>>16u))*${u(space.hash[0])};h=(h^(h>>15u))*${u(space.hash[1])};return h^(h>>16u);}
fn orbcraftLight(n:vec3f,color:vec3f,depth:f32)->vec3f{
let sun=max(0.,dot(n,${v3('vec3f', light.sun)}));
let rim=pow(max(0.,1.-depth),${f(light.rim.power)})*(${f(light.rim.base)}+${f(light.rim.sun)}*sun);
var glint=0.;if(color.b>color.r*${f(light.glint.water)}){glint=${f(light.glint.gain)}*pow(max(0.,dot(n,${v3('vec3f', light.glint.direction)})),${f(light.glint.power)});}
return color*(${f(light.ambient)}+${f(light.diffuse)}*sqrt(sun))+(rim*${v3('vec3f', light.rim.color)}+glint)/255.;}
fn orbcraftSpace(p:vec2f,viewport:vec3f,seed:u32)->vec3f{
let uv=(p-.5*viewport.xy)/viewport.z;
let glow=1./(1.+${f(space.falloff)}*abs(dot(uv,uv)-1.));
let h=orbcraftStar(seed,u32(p.x)+u32(p.y)*u32(viewport.x));
var star=0.;if(h<${u(space.star.threshold)}){star=${f(space.star.base)}+f32(h&${u(space.star.mask)});}
return (${v3('vec3f', space.base)}+star+glow*${v3('vec3f', space.glow)})/255.;}
`}
export const wgslLight: string = /* @__PURE__ */ makeWgslLight(lightContract)
