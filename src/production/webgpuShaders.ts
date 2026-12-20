// The WGSL and the data contract of the GPU production surface, shared by the browser WebGPU renderer (`./webgpu`)
// and the native wgpu renderer (`./wgpu`, `native/wgpu`): one shader source, one packing of the inputs, one camera.
import type {Recipe} from './recipe'
import {isBuiltinPalette, paint} from './plugins'
import {shotAt} from './timeline'
import {space, wgslLight} from './light'

const LUT_MIN = -5000, LUT_MAX = 4000, LUT_STEP = 1

// 0.48: the shaders that read the light table are made by calls marked pure: a module-level read of `space.hash` or a
// template that interpolates kept both in every bundle that imported this module.
function makeComputeWgsl(): string {const [H0, H1] = space.hash; return /* wgsl */`
struct Params {n:u32, rows:u32, count:u32, seed:u32, radius:f32, sea:f32, exaggeration:f32, edits:u32,
  lutMin:f32, lutStep:f32, lutSize:u32, lutAt:u32, editAt:u32, generate:u32, keepColors:u32, _b:u32}
@group(0) @binding(0) var<uniform> P:Params;
@group(0) @binding(1) var<storage,read> tables:array<u32>;
@group(0) @binding(2) var<storage,read_write> heights:array<f32>;
@group(0) @binding(3) var<storage,read_write> positions:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> normals:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> colors:array<u32>;
@group(0) @binding(6) var<storage,read_write> indices:array<u32>;
@group(0) @binding(7) var<storage,read_write> extent:atomic<u32>;
fn table(i:u32)->f32{return bitcast<f32>(tables[i]);}
fn row(v:u32)->vec2<u32>{
  if(v==0u){return vec2<u32>(0u,0u);} if(v==P.count-1u){return vec2<u32>(P.rows,0u);}
  return vec2<u32>(1u+(v-1u)/P.n,(v-1u)%P.n);}
fn direction(v:u32)->vec3f{
  let ji=row(v);let y=table(2u*(P.n+ji.x));let r=table(2u*(P.n+ji.x)+1u);
  return vec3f(r*table(2u*ji.y),y,r*table(2u*ji.y+1u));}
fn missing(h:f32)->bool{return (bitcast<u32>(h)&0x7fffffffu)>0x7f800000u;}
const F=vec3<u32>(73856093u,19349663u,83492791u);
fn noise(p:vec3f,seed:u32)->f32{
  let base=floor(p);let u=p-base;let w=u*u*(3.-2.*u);
  let a=bitcast<vec3<u32>>(vec3<i32>(base))*F;var sum=0.;
  for(var i=0u;i<8u;i++){
    let s=vec3<u32>(i&1u,(i>>1u)&1u,i>>2u);let c=a+s*F;
    var h=seed^c.x^c.y^c.z;h=(h^(h>>16u))*${H0}u;h=(h^(h>>15u))*${H1}u;
    let k=select(1.-w,w,s==vec3<u32>(1u));
    sum+=f32(bitcast<i32>(h^(h>>16u)))/2147483648.*k.x*k.y*k.z;}
  return sum;}
@compute @workgroup_size(64) fn generate(@builtin(global_invocation_id) id:vec3<u32>){
  let v=id.x;if(v>=P.count){return;}
  let d=direction(v);var h=-200.;var f=2.35;var amp=5200.;
  for(var j=0u;j<7u;j++){h+=noise(d*f,P.seed+j)*amp;f*=2.09;amp*=.54;}
  heights[v]=h;}
@compute @workgroup_size(64) fn surface(@builtin(global_invocation_id) id:vec3<u32>){
  let v=id.x;if(v>=P.count){return;}
  let d=direction(v);var h=heights[v];let gone=missing(h);
  if(!gone){
    for(var e=0u;e<P.edits;e++){
      let o=P.editAt+8u*e;
      let cosd=d.x*table(o)+d.y*table(o+1u)+d.z*table(o+2u);
      if(cosd<table(o+3u)){continue;}
      let radius=table(o+4u);let dist=acos(clamp(cosd,-1.,1.))*P.radius;
      if(dist>=radius){continue;}
      let t=1.-dist/radius;let delta=table(o+5u)*t*t;let mode=tables[o+7u];
      if(mode==0u){h+=delta;}else if(mode==1u){h-=delta;}
      else{let goal=table(o+6u)-h;h+=sign(goal)*min(abs(goal),delta);}}
    heights[v]=h;}
  var rgb=98u|(98u<<8u)|(98u<<16u);var r=P.radius;
  if(!gone){
    let height=h-P.sea;
    let x=clamp((height-P.lutMin)/P.lutStep,0.,f32(P.lutSize-1u));let k=min(u32(x),P.lutSize-2u);
    let a=unpack4x8unorm(tables[P.lutAt+k]);let b=unpack4x8unorm(tables[P.lutAt+k+1u]);
    let c=floor(mix(a,b,x-f32(k))*255.+.5);
    rgb=u32(c.r)|(u32(c.g)<<8u)|(u32(c.b)<<16u);
    r=P.radius+P.exaggeration*max(height,0.);}
  if(P.keepColors==0u){colors[v]=rgb|0xff000000u;}positions[v]=vec4f(d*r,1.);
  atomicMax(&extent,bitcast<u32>(r));}
fn vid(j:u32,i:u32)->u32{if(j==0u){return 0u;}if(j==P.rows){return P.count-1u;}return 1u+(j-1u)*P.n+i%P.n;}
fn corner(j:u32,i:u32)->vec3f{return positions[vid(j,i)].xyz;}
fn faceA(j:u32,i:u32)->vec3f{let a=corner(j,i);return cross(corner(j+1u,i)-a,corner(j,i+1u)-a);}
fn faceB(j:u32,i:u32)->vec3f{let b=corner(j,i+1u);return cross(corner(j+1u,i)-b,corner(j+1u,i+1u)-b);}
@compute @workgroup_size(64) fn normal(@builtin(global_invocation_id) id:vec3<u32>){
  let v=id.x;if(v>=P.count){return;}
  var s=vec3f(0.);
  if(v==0u){for(var i=0u;i<P.n;i++){s+=faceB(0u,i);}}
  else if(v==P.count-1u){for(var i=0u;i<P.n;i++){s+=faceA(P.rows-1u,i);}}
  else{
    let ji=row(v);let j=ji.x;let i=ji.y;let m=i+P.n-1u;
    s=faceA(j,i)+faceA(j,m)+faceB(j-1u,i)+faceB(j-1u,m);
    if(j+1u<P.rows){s+=faceB(j,m);}
    if(j>1u){s+=faceA(j-1u,i);}}
  normals[v]=vec4f(normalize(s),0.);}
@compute @workgroup_size(64) fn connect(@builtin(global_invocation_id) id:vec3<u32>){
  let q=id.x;if(q>=P.rows*P.n){return;}
  let j=q/P.n;let i=q%P.n;
  let a=vid(j,i);let b=vid(j,i+1u);let c=vid(j+1u,i);let d=vid(j+1u,i+1u);
  if(j==0u){let o=3u*i;indices[o]=b;indices[o+1u]=c;indices[o+2u]=d;return;}
  if(j+1u==P.rows){let o=3u*(P.n+(j-1u)*2u*P.n+i);indices[o]=a;indices[o+1u]=c;indices[o+2u]=b;return;}
  let o=3u*(P.n+(j-1u)*2u*P.n+2u*i);
  indices[o]=a;indices[o+1u]=c;indices[o+2u]=b;indices[o+3u]=b;indices[o+4u]=c;indices[o+5u]=d;}
`}
export const computeWgsl: string = /* @__PURE__ */ makeComputeWgsl()

function makeRenderWgsl(): string {return /* wgsl */`
struct Camera {m0:vec4f, m1:vec4f, m2:vec4f, scale:vec4f, sky:vec4f, seed:vec4<u32>}
@group(0) @binding(0) var<uniform> C:Camera;
@group(0) @binding(1) var<storage,read> extentBits:array<u32>;
${wgslLight}
struct Out {@builtin(position) pos:vec4f, @location(0) lit:vec3f}
@vertex fn planet(@location(0) p:vec4f,@location(1) n:vec4f,@location(2) c:vec4f)->Out{
  let view=mat3x3f(C.m0.xyz,C.m1.xyz,C.m2.xyz);
  let xyz=(view*p.xyz)/bitcast<f32>(extentBits[0]);
  var o:Out;o.pos=vec4f(xyz.xy*C.scale.xy,.5-.495*xyz.z,1.);
  o.lit=orbcraftLight(view*n.xyz,c.rgb,xyz.z);return o;}
@fragment fn lit(i:Out)->@location(0) vec4f{return vec4f(i.lit,1.);}
@vertex fn fullscreen(@builtin(vertex_index) v:u32)->@builtin(position) vec4f{
  return vec4f(select(-1.,3.,v==1u),select(-1.,3.,v==2u),0.,1.);}
@fragment fn sky(@builtin(position) q:vec4f)->@location(0) vec4f{
  return vec4f(orbcraftSpace(q.xy-.5,C.sky.xyz,C.seed.x),1.);}
`}
export const renderWgsl: string = /* @__PURE__ */ makeRenderWgsl()


export interface SurfaceInputs {
  /** 64-byte uniform block `Params` of `computeWgsl`. */
  params: ArrayBuffer
  /** Grid sin/cos, palette LUT and edits, `tables` of `computeWgsl`. */
  tables: ArrayBuffer
  /** Elevations as f32, or undefined when the GPU generates the illustrative relief. */
  heights?: Float32Array
  /** Albedo packed as RGBA8 per vertex, or undefined when the palette of the recipe colours the surface on the GPU. */
  colors?: Uint32Array
  segments: number
  rows: number
  count: number
  /** Triangles. */
  faces: number
  radiusM: number
}

/** Pack a validated recipe (and optional elevations, one per vertex) for `computeWgsl`. */
export function surfaceInputs(r: Recipe, elevations?: ArrayLike<number>, colors?: ArrayLike<number>): SurfaceInputs {
  const n = r.segments, rows = n / 2, count = 2 + n * (rows - 1), faces = (count - 2) * 2
  if (elevations && elevations.length !== count) throw RangeError('Expected ' + count + ' elevations')
  if (colors && colors.length !== count * 3) throw RangeError('Expected ' + count * 3 + ' colour channels')
  // Registered materials may depend on position: only the built-in palettes are tabulated for the GPU.
  if (!colors && !isBuiltinPalette(r.palette)) throw Error('Material ' + r.palette + ' runs on the CPU: pass prepared colours')
  // Tables: sin/cos of the grid (as `buildSurface`), the palette LUT (from `paint`, the one palette implementation),
  // and the edits.
  const lutSize = Math.round((LUT_MAX - LUT_MIN) / LUT_STEP) + 1, angleCount = 3 * n + 2
  const tables = new ArrayBuffer((angleCount + lutSize + 8 * r.edits.length) * 4)
  const f32 = new Float32Array(tables), u32 = new Uint32Array(tables)
  for (let i = 0; i < n; i++) {
    const angle = (i * 360 / n - 180) * Math.PI / 180
    f32[2 * i] = Math.sin(angle)
    f32[2 * i + 1] = Math.cos(angle)
  }
  for (let j = 0; j <= rows; j++) {
    const angle = (90 - j * 180 / rows) * Math.PI / 180
    f32[2 * (n + j)] = Math.sin(angle)
    f32[2 * (n + j) + 1] = Math.cos(angle)
  }
  const rgb = new Uint8Array(3)
  for (let k = 0; k < lutSize; k++) {
    if (isBuiltinPalette(r.palette)) paint(rgb, 0, r.palette, LUT_MIN + k * LUT_STEP)
    u32[angleCount + k] = (rgb[0] | rgb[1] << 8 | rgb[2] << 16 | 255 << 24) >>> 0
  }
  const editAt = angleCount + lutSize
  r.edits.forEach((e, k) => {
    const lat = e.latitude * Math.PI / 180, lon = e.longitude * Math.PI / 180, o = editAt + 8 * k
    f32.set([Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon), Math.cos(Math.min(Math.PI, e.radiusM / r.radiusM)),
      e.radiusM, e.strengthM, e.targetM ?? 0], o)
    u32[o + 7] = e.mode === 'raise' ? 0 : e.mode === 'lower' ? 1 : 2
  })
  const params = new ArrayBuffer(64), pf = new Float32Array(params), pu = new Uint32Array(params)
  pu.set([n, rows, count, r.seed]); pf.set([r.radiusM, r.seaLevelM, r.exaggeration], 4); pu[7] = r.edits.length
  pf[8] = LUT_MIN; pf[9] = LUT_STEP; pu.set([lutSize, angleCount, editAt, elevations ? 0 : 1], 10)
  let packed: Uint32Array | undefined
  if (colors) {
    packed = new Uint32Array(count)
    for (let i = 0; i < count; i++) packed[i] = (colors[3 * i] | colors[3 * i + 1] << 8 | colors[3 * i + 2] << 16 | 255 << 24) >>> 0
    pu[14] = 1
  }
  return {params, tables, heights: elevations ? Float32Array.from(elevations) : undefined, colors: packed, segments: n, rows, count, faces, radiusM: r.radiusM}
}

/** Bytes of the `Camera` uniform block of `renderWgsl`. */
export const CAMERA_BYTES = 96

/** Write the camera of `frame` into `out` (CAMERA_BYTES) for a width × height frame; returns whether to draw the sky. */
export function cameraUniforms(settings: Recipe, frame: number, width: number, height: number, out: ArrayBuffer, offset = 0) {
  const cf = new Float32Array(out, offset, CAMERA_BYTES / 4), cu = new Uint32Array(out, offset, CAMERA_BYTES / 4)
  const shot = shotAt(settings, frame)
  const lon = shot.longitude * Math.PI / 180, lat = shot.latitude * Math.PI / 180
  const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
  const radius = Math.min(width, height) * shot.fill / 2
  cf.set([a, -b * d, b * c, 0, 0, c, d, 0, -b, -a * d, a * c, 0, 2 * radius / width, 2 * radius / height, 0, 0, width, height, radius, 0])
  cu.fill(0, 20)
  cu[20] = settings.seed
  return settings.background === 'space'
}

/**
 * RGBA (the resolved frame) to planar yuv420p, BT.601 limited range as FFmpeg's default RGB conversion, chroma the mean
 * of each 2 × 2 block: `luma` writes four Y samples per u32 (dispatch width/4 × height in 8 × 8 groups), `chroma` four
 * Cb and four Cr (width/8 × height/2). Needs width divisible by 8 and an even height. Halves what leaves the GPU and
 * spares FFmpeg the conversion.
 */
export const yuvWgsl = /* wgsl */`
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> yuv:array<u32>;
fn luma8(c:vec3f)->u32{return u32(clamp(round(16.+dot(c,vec3f(65.481,128.553,24.966))),0.,255.));}
@compute @workgroup_size(8,8) fn luma(@builtin(global_invocation_id) id:vec3<u32>){
  let d=textureDimensions(src);let x=id.x*4u;if(x>=d.x||id.y>=d.y){return;}
  var w=0u;for(var k=0u;k<4u;k++){w|=luma8(textureLoad(src,vec2<u32>(x+k,id.y),0).rgb)<<(8u*k);}
  yuv[(id.y*d.x+x)/4u]=w;}
@compute @workgroup_size(8,8) fn chroma(@builtin(global_invocation_id) id:vec3<u32>){
  let d=textureDimensions(src);let cw=d.x/2u;let ch=d.y/2u;let x=id.x*4u;if(x>=cw||id.y>=ch){return;}
  var u=0u;var v=0u;
  for(var k=0u;k<4u;k++){
    let p=vec2<u32>(2u*(x+k),2u*id.y);
    let c=.25*(textureLoad(src,p,0).rgb+textureLoad(src,p+vec2<u32>(1u,0u),0).rgb+textureLoad(src,p+vec2<u32>(0u,1u),0).rgb+textureLoad(src,p+vec2<u32>(1u,1u),0).rgb);
    u|=u32(clamp(round(128.+dot(c,vec3f(-37.797,-74.203,112.))),0.,255.))<<(8u*k);
    v|=u32(clamp(round(128.+dot(c,vec3f(112.,-93.786,-18.214))),0.,255.))<<(8u*k);}
  let base=d.x*d.y/4u;let i=(id.y*cw+x)/4u;
  yuv[base+i]=u;yuv[base+cw*ch/4u+i]=v;}
`
