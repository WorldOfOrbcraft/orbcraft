// Post-impact shock pressure field, rendering only: the simulation, saves and replays never read it. A damped scalar
// wave u_tt = c(x)² ∇²u − σ(x) u_t on a small grid is stepped with the explicit leapfrog stencil
//   u' = (u + (u − u₋)(1 − σ) + k ∇²u)(1 − σ/4),  k = (c dt/dx)²,
// where the speed c depends on direction (an oblique impact throws a stronger downrange front) and on a smooth
// crustal modulation, and σ is a weak interior loss plus an absorbing rim. It is an illustrative model of a front with
// geometric spreading and a rarefaction tail, not a hydrocode: no equation of state, no material strength.
// The stencil runs on the GPU as a WebGL2 fragment shader ping-pong over RGBA32F textures (EXT_color_buffer_float,
// no software GL), and on the CPU with the same arithmetic as the reference and the fallback. At creation the GPU is
// checked against the reference over a few steps and a lost or disagreeing context drops to the CPU, so `backend`
// ('webgl2' or 'cpu') tells what actually runs. The field is a fixed function of the step count: it is advanced
// forward once, each requested step is rendered once into a small transparent canvas that `draw` stretches over the
// target, so any number of bursts at any ages share one run and nothing depends on a random source or the clock.
// Fields created together share one run (one GL context, one cache of steps) through a reference count. The pressure
// that falls below ambient behind the crest is drawn as a faint cool tail, the frame between two steps is a cross-fade
// of both, far-away fronts sample a box-filtered mip of the frame, and `draw` takes an optional pose (heading and
// obliquity of the impact) that turns and elongates the front without touching the cached run.

export const SHOCK_GRID = 96
export const SHOCK_STEPS = 96
const CHECK_STEPS = 20
const MIP_LEVELS = 4
const TAIL_GAIN = .8
const TAIL_ALPHA = .35
const ELONGATION = .6
const COURANT = .34
const DIRECTION = .55

const smooth = (a:number,b:number,x:number) => {const t = Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
const frac = Math.fround

/** The medium on the grid: per cell k = (c dt/dx)², the loss σ and the display window (zero at the rim and corners,
 * so the overlay never has a square edge). Row index iy is the canvas row. RGBA float, a unused. */
export function shockMedium(n=SHOCK_GRID) {
  const out = new Float32Array(n*n*4)
  for (let iy = 0;iy < n;iy++) for (let ix = 0;ix < n;ix++) {
    const x = (ix+.5)/n*2-1, y = (iy+.5)/n*2-1, r = Math.hypot(x,y), th = Math.atan2(y,x)
    const f = 1+.18*Math.cos(th-DIRECTION)+.05*Math.cos(2*th-1.3)+.04*Math.sin(5*x+1.3)*Math.sin(4.3*y+.4)
    const o = (iy*n+ix)*4, edge = smooth(.8,1,r)
    out[o] = (COURANT*f)**2
    out[o+1] = .002+.3*edge*edge
    out[o+2] = 1-smooth(.85,1,r)
  }
  return out
}

/** Initial displacement: an elongated pulse along the impact direction, slightly uprange of the centre, plus a smaller
 * one for the vapour core. State is (u, u₋), with u₋ chosen so the first leapfrog step is the half step from rest. */
export function shockInitial(medium:Float32Array,n=SHOCK_GRID) {
  const u = new Float32Array(n*n), cd = Math.cos(DIRECTION), sd = Math.sin(DIRECTION)
  for (let iy = 0;iy < n;iy++) for (let ix = 0;ix < n;ix++) {
    const x = (ix+.5)/n*2-1+.04*cd, y = (iy+.5)/n*2-1+.04*sd
    const a = x*cd+y*sd, b = -x*sd+y*cd
    u[iy*n+ix] = frac(Math.exp(-(a*a/(2*.055*.055)+b*b/(2*.04*.04)))+.5*Math.exp(-(x*x+y*y)/(2*.03*.03)))
  }
  const state = new Float32Array(n*n*4), at = (ix:number,iy:number) => ix < 0 || iy < 0 || ix >= n || iy >= n ? 0 : u[iy*n+ix]
  for (let iy = 0;iy < n;iy++) for (let ix = 0;ix < n;ix++) {
    const i = iy*n+ix, lap = at(ix+1,iy)+at(ix-1,iy)+at(ix,iy+1)+at(ix,iy-1)-4*u[i]
    state[i*4] = u[i]
    state[i*4+1] = u[i]+.5*medium[i*4]*lap
  }
  return state
}

/** Display gain of step s: the crest decays about as s^-½ (geometric spreading of the ring, then the loss), so this keeps it near full light. */
export const shockGain = (step:number) => .68*Math.sqrt(Math.max(step,6))

/** Colour of one cell. Compression (u ≥ 0) is a hot ramp from deep orange at the foot of the front to pale yellow at
 * its crest; the rarefaction behind it (u < 0) is a faint cool blue, so the tail the model computes is seen too.
 * Straight (not premultiplied) RGBA bytes, transparent where there is nothing. Same arithmetic as the fragment shader. */
export function shockHeat(u:number,window:number,gain:number,out:Uint8ClampedArray,o:number) {
  if (u < 0) {
    const t = Math.min(1,-u*gain*TAIL_GAIN)
    out[o] = Math.round(255*(.28+.2*t))
    out[o+1] = Math.round(255*(.42+.25*t))
    out[o+2] = 255
    out[o+3] = Math.round(255*Math.pow(t,.9)*TAIL_ALPHA*window)
    return
  }
  const i = Math.min(1,Math.max(0,u*gain)), s = Math.pow(i,.8)
  out[o] = 255
  out[o+1] = Math.round(255*(.3+.62*i*i))
  out[o+2] = Math.round(255*(.08+.55*i*i*i))
  out[o+3] = Math.round(255*s*.9*window)
}

/** One level down a mip chain: 2×2 boxes averaged in premultiplied light, so a thin bright front keeps its energy and
 * its colour instead of being smeared into the transparent cells beside it. Straight RGBA in, straight RGBA out. */
export function shockMip(src:Uint8ClampedArray,n:number) {
  const m = n>>1, out = new Uint8ClampedArray(m*m*4)
  for (let y = 0;y < m;y++) for (let x = 0;x < m;x++) {
    let a = 0, r = 0, g = 0, b = 0
    for (let dy = 0;dy < 2;dy++) for (let dx = 0;dx < 2;dx++) {
      const i = ((2*y+dy)*n+2*x+dx)*4, w = src[i+3]
      a += w;r += src[i]*w;g += src[i+1]*w;b += src[i+2]*w
    }
    const o = (y*m+x)*4
    if (a > 0) {out[o] = Math.round(r/a);out[o+1] = Math.round(g/a);out[o+2] = Math.round(b/a)}
    out[o+3] = Math.round(a/4)
  }
  return out
}


interface Engine {
  readonly step:number
  /** True once the GPU context is known to be gone (a `webglcontextlost` event): the run then drops to the CPU before touching it. */
  readonly lost?:boolean
  advance(count:number):void
  /** RGBA bytes of the pressure field at the current step. */
  frame():Uint8ClampedArray
  /** u of every cell (for checks). */
  field():Float32Array
  reset():void
  dispose():void
}

/** The reference: the stencil in plain arithmetic. Also the fallback. */
export function createShockReference(n=SHOCK_GRID):Engine {
  const medium = shockMedium(n), initial = shockInitial(medium,n)
  let u = new Float32Array(n*n), p = new Float32Array(n*n), q = new Float32Array(n*n), step = 0
  function reset() {
    for (let i = 0;i < n*n;i++) {u[i] = initial[i*4];p[i] = initial[i*4+1]}
    step = 0
  }
  reset()
  return {
    get step() {return step},
    advance(count) {
      for (let s = 0;s < count;s++) {
        for (let iy = 0;iy < n;iy++) for (let ix = 0;ix < n;ix++) {
          const i = iy*n+ix, c = u[i], m = i*4
          const lap = (ix+1 < n ? u[i+1] : 0)+(ix > 0 ? u[i-1] : 0)+(iy+1 < n ? u[i+n] : 0)+(iy > 0 ? u[i-n] : 0)-4*c
          const sg = medium[m+1]
          q[i] = (c+(c-p[i])*(1-sg)+medium[m]*lap)*(1-.25*sg)
        }
        const t = p;p = u;u = q;q = t
        step++
      }
    },
    frame() {
      const out = new Uint8ClampedArray(n*n*4), gain = shockGain(step)
      for (let i = 0;i < n*n;i++) shockHeat(u[i],medium[i*4+2],gain,out,i*4)
      return out
    },
    field:() => u.slice(),
    reset,
    dispose() {},
  }
}

const VERT = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}`
const STEP = `#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D uState;uniform highp sampler2D uMedium;uniform int uN;
out vec4 o;
float at(ivec2 q){return (q.x<0||q.y<0||q.x>=uN||q.y>=uN)?0.0:texelFetch(uState,q,0).r;}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);vec4 s=texelFetch(uState,p,0);vec2 m=texelFetch(uMedium,p,0).xy;
  float lap=at(p+ivec2(1,0))+at(p-ivec2(1,0))+at(p+ivec2(0,1))+at(p-ivec2(0,1))-4.0*s.r;
  o=vec4((s.r+(s.r-s.g)*(1.0-m.y)+m.x*lap)*(1.0-0.25*m.y),s.r,0.0,0.0);
}`
const COLOR = `#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D uState;uniform highp sampler2D uMedium;uniform float uGain;
out vec4 o;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);float u=texelFetch(uState,p,0).r;float w=texelFetch(uMedium,p,0).z;
  if(u<0.0){float t=clamp(-u*uGain*0.8,0.0,1.0);o=vec4(0.28+0.2*t,0.42+0.25*t,1.0,pow(t,0.9)*0.35*w);}
  else{float i=clamp(u*uGain,0.0,1.0);o=vec4(1.0,0.3+0.62*i*i,0.08+0.55*i*i*i,pow(i,0.8)*0.9*w);}
}`

type Canvas = HTMLCanvasElement|OffscreenCanvas
function makeCanvas(w:number,h:number,like?:CanvasRenderingContext2D):Canvas|null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w,h)
  const doc = typeof document !== 'undefined' ? document : like?.canvas?.ownerDocument
  if (!doc) return null
  const c = doc.createElement('canvas')
  c.width = w;c.height = h
  return c
}

/** The same stencil as a WebGL2 fragment shader over RGBA32F ping-pong targets. Null without the float render target
 * extension, a software renderer or a failed check against the reference.
 * Resources are made once and kept: immutable texture storage (a reset rewrites the texels, it does not reallocate),
 * uniform locations and sampler units are resolved and set once, so a step is three GL calls (target, source, draw). */
function createGpu(n:number):Engine|null {
  const canvas = makeCanvas(n,n)
  if (!canvas) return null
  let gl:WebGL2RenderingContext|null = null
  try {gl = canvas.getContext('webgl2',{alpha:true,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false,
    failIfMajorPerformanceCaveat:true,powerPreference:'low-power'}) as WebGL2RenderingContext|null} catch {return null}
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
  const g = gl, programs:WebGLProgram[] = [], textures:WebGLTexture[] = [], buffers:WebGLFramebuffer[] = []
  let lost = false, closed = false
  const onLost = (e:Event) => {e.preventDefault?.();lost = true}
  canvas.addEventListener?.('webglcontextlost',onLost as EventListener)
  function dispose() {
    if (closed) return
    closed = true
    canvas!.removeEventListener?.('webglcontextlost',onLost as EventListener)
    for (const p of programs) g.deleteProgram(p)
    for (const t of textures) g.deleteTexture(t)
    for (const f of buffers) g.deleteFramebuffer(f)
    programs.length = textures.length = buffers.length = 0
    try {g.getExtension('WEBGL_lose_context')?.loseContext()} catch {}
  }
  function program(src:string) {
    const make = (type:number,code:string) => {
      const s = g.createShader(type)!
      g.shaderSource(s,code);g.compileShader(s)
      if (!g.getShaderParameter(s,g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) || 'shader')
      return s
    }
    const p = g.createProgram()!, v = make(g.VERTEX_SHADER,VERT), f = make(g.FRAGMENT_SHADER,src)
    g.attachShader(p,v);g.attachShader(p,f);g.linkProgram(p)
    g.deleteShader(v);g.deleteShader(f)
    if (!g.getProgramParameter(p,g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) || 'link')
    programs.push(p)
    return p
  }
  function texture(internal:number,format:number,type:number,data:ArrayBufferView|null) {
    const t = g.createTexture()!
    g.bindTexture(g.TEXTURE_2D,t)
    g.texStorage2D(g.TEXTURE_2D,1,internal,n,n)
    if (data) g.texSubImage2D(g.TEXTURE_2D,0,0,0,n,n,format,type,data)
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST)
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE)
    textures.push(t)
    return t
  }
  function target(t:WebGLTexture,what:string) {
    const f = g.createFramebuffer()!
    g.bindFramebuffer(g.FRAMEBUFFER,f)
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,t,0)
    buffers.push(f)
    if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) throw new Error(what)
    return f
  }
  try {
    const stepProgram = program(STEP), colorProgram = program(COLOR)
    const medium = shockMedium(n), initial = shockInitial(medium,n)
    const mediumTex = texture(g.RGBA32F,g.RGBA,g.FLOAT,medium)
    const state = [texture(g.RGBA32F,g.RGBA,g.FLOAT,initial),texture(g.RGBA32F,g.RGBA,g.FLOAT,null)]
    const fbo = [target(state[0],'float target'),target(state[1],'float target')]
    const colorTex = texture(g.RGBA8,g.RGBA,g.UNSIGNED_BYTE,null), colorFbo = target(colorTex,'colour target')
    // One-time state: the medium lives on unit 1 for good, both programs read state from unit 0 and medium from unit 1.
    const gainAt = g.getUniformLocation(colorProgram,'uGain')
    for (const p of [stepProgram,colorProgram]) {
      g.useProgram(p)
      g.uniform1i(g.getUniformLocation(p,'uState'),0);g.uniform1i(g.getUniformLocation(p,'uMedium'),1)
    }
    g.useProgram(stepProgram);g.uniform1i(g.getUniformLocation(stepProgram,'uN'),n)
    g.activeTexture(g.TEXTURE1);g.bindTexture(g.TEXTURE_2D,mediumTex)
    g.activeTexture(g.TEXTURE0)
    g.viewport(0,0,n,n)
    g.disable(g.BLEND);g.disable(g.DEPTH_TEST)
    let cur = 0, step = 0, active:WebGLProgram = stepProgram
    const use = (p:WebGLProgram) => {if (active !== p) {g.useProgram(p);active = p}}
    const alive = () => {if (lost || g.isContextLost()) throw new Error('context lost')}
    const engine:Engine = {
      get step() {return step},
      get lost() {return lost},
      advance(count) {
        alive()
        if (count <= 0) return
        use(stepProgram)
        for (let s = 0;s < count;s++) {
          g.bindFramebuffer(g.FRAMEBUFFER,fbo[1-cur])
          g.bindTexture(g.TEXTURE_2D,state[cur])
          g.drawArrays(g.TRIANGLES,0,3)
          cur = 1-cur;step++
        }
      },
      frame() {
        alive()
        use(colorProgram)
        g.bindFramebuffer(g.FRAMEBUFFER,colorFbo)
        g.bindTexture(g.TEXTURE_2D,state[cur])
        g.uniform1f(gainAt,shockGain(step))
        g.drawArrays(g.TRIANGLES,0,3)
        const bytes = new Uint8Array(n*n*4)
        g.readPixels(0,0,n,n,g.RGBA,g.UNSIGNED_BYTE,bytes)
        return new Uint8ClampedArray(bytes.buffer)
      },
      field() {
        g.bindFramebuffer(g.FRAMEBUFFER,fbo[cur])
        const all = new Float32Array(n*n*4), u = new Float32Array(n*n)
        g.readPixels(0,0,n,n,g.RGBA,g.FLOAT,all)
        for (let i = 0;i < n*n;i++) u[i] = all[i*4]
        return u
      },
      reset() {
        g.bindTexture(g.TEXTURE_2D,state[0])
        g.texSubImage2D(g.TEXTURE_2D,0,0,0,n,n,g.RGBA,g.FLOAT,initial)
        cur = 0;step = 0
      },
      dispose,
    }
    // Check against the reference over a few steps: the state to a tenth of a percent of the peak, the bytes to a few
    // levels (the GPU may fuse multiply-adds and rounds colour to nearest).
    const ref = createShockReference(n)
    engine.advance(CHECK_STEPS);ref.advance(CHECK_STEPS)
    const a = engine.field(), b = ref.field()
    let peak = 0, worst = 0
    for (let i = 0;i < a.length;i++) {
      if (!Number.isFinite(a[i])) throw new Error('non-finite')
      peak = Math.max(peak,Math.abs(b[i]));worst = Math.max(worst,Math.abs(a[i]-b[i]))
    }
    if (worst > 1e-3*Math.max(peak,1e-6)) throw new Error('field mismatch')
    const fa = engine.frame(), fb = ref.frame()
    for (let i = 0;i < fa.length;i++) if (Math.abs(fa[i]-fb[i]) > 3) throw new Error('frame mismatch')
    engine.reset()
    return engine
  } catch {
    dispose()
    return null
  }
}

export interface ShockStats {
  readonly backend:string
  /** Fields currently sharing the run. */
  readonly users:number
  /** Steps the stencil has advanced, replays after a fallback included. */
  readonly advanced:number
  /** Colour passes (one per step ever drawn). */
  readonly frames:number
  /** Times the GPU engine was given up for the CPU. */
  readonly fallbacks:number
  /** Steps whose bytes are held. */
  readonly cached:number
}

/** The run behind the fields: the engine, its backend and the bytes of every step it has passed. */
interface Run {
  readonly backend:string
  bytesAt(step:number):Uint8ClampedArray|undefined
  stats(users:number):ShockStats
  dispose():void
}

function createRun(n:number):Run {
  const raw = new Map<number,Uint8ClampedArray>()
  let backend = 'cpu', engine:Engine|null = null, known = -1, advanced = 0, frames = 0, fallbacks = 0
  const gpu = createGpu(n)
  if (gpu) {engine = gpu;backend = 'webgl2'}
  else engine = createShockReference(n)
  const paint = () => {const f = engine!.frame();frames++;return f}
  // The GPU is given up without throwing away what it already produced: the frames stored so far stay (they agree with
  // the reference to a few levels, checked at creation) and the CPU is only caught up silently, without colour passes.
  function degrade() {
    engine?.dispose()
    engine = createShockReference(n);backend = 'cpu';fallbacks++
    if (known > 0) {engine.advance(known);advanced += known}
  }
  function fill(step:number) {
    if (known < 0) {raw.set(0,paint());known = 0}
    while (known < step) {engine!.advance(1);advanced++;raw.set(known+1,paint());known++}
  }
  return {
    get backend() {return backend},
    bytesAt(step) {
      const have = raw.get(step)
      if (have || !engine) return have
      try {
        if (engine.lost) throw new Error('context lost')
        fill(step)
      } catch {
        if (backend === 'cpu') return raw.get(step)
        degrade()
        fill(step)
      }
      return raw.get(step)
    },
    stats:users => ({backend,users,advanced,frames,fallbacks,cached:raw.size}),
    dispose() {engine?.dispose();engine = null;raw.clear()},
  }
}

// Fields share one run (one GL context among the few a page may hold, one stencil pass per step however many overlays
// ask). The last field to be disposed takes the run down.
let pool:{run:Run,users:number}|null = null
function acquire(n:number) {
  pool ??= {run:createRun(n),users:0}
  pool.users++
  return pool
}
function release(held:{run:Run,users:number}) {
  if (--held.users > 0) return
  held.run.dispose()
  if (pool === held) pool = null
}
/** Drops the shared run at once (teardown, hot reload, tests). Fields still alive draw nothing afterwards. */
export function releaseShockRuns() {
  pool?.run.dispose();pool = null
}

/** Where the front points and how slanted the impact was, both optional. `heading` is the downrange direction in
 * radians in the target's own coordinates (x right, y down, like canvas rotation); `obliquity` 0 is head-on and 1
 * grazing. */
export interface ShockPose {heading?:number,obliquity?:number}

export interface ShockField {
  draw(ctx:CanvasRenderingContext2D,x:number,y:number,radius:number,age:number,strength:number,pose?:ShockPose):void
  dispose():void
  readonly backend:string
  stats():ShockStats
}

/** The elongation of an oblique front: stretched along the heading and squeezed across it by the inverse, so the lit
 * area (and with it the light) is the same as head-on. */
export const shockElongation = (obliquity:number) => 1+ELONGATION*Math.min(1,Math.max(0,obliquity||0))

/** Mip level for a front drawn `pixels` wide: the smallest stored frame that is still at least that wide. */
export const shockMipLevel = (pixels:number,n=SHOCK_GRID) =>
  Math.min(MIP_LEVELS-1,Math.max(0,Math.floor(Math.log2(n/Math.max(pixels,1)))))

function deviceScale(ctx:CanvasRenderingContext2D) {
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  return m ? Math.hypot(m.a,m.b) || 1 : 1
}

/** A shock overlay generator. `draw` paints, additively and under the context's current transform, the pressure front
 * of a burst of the given radius centred at (x,y): age and strength in 0..1 (age 0 the contact, 1 the end of the
 * front's run; strength scales the light only). The field covers the square of half-side `radius`, its front reaches
 * about 0.7 radius uprange and 0.9 downrange at age 1, and its alpha is zero at the rim, so no square shows. An
 * oblique `pose` turns the front's downrange side to the heading and stretches it by up to 1.6 along it (the field
 * then reaches 1.6 radius). Call `dispose` when done. */
export function createShockField():ShockField {
  const n = SHOCK_GRID, frames = new Map<number,Canvas>(), held = acquire(n)
  let disposed = false
  function frameAt(step:number,level:number,like:CanvasRenderingContext2D) {
    const key = step*MIP_LEVELS+level, known = frames.get(key)
    if (known) return known
    const bytes = held.run.bytesAt(step)
    if (!bytes) return null
    let data = bytes, size = n
    for (let l = 0;l < level;l++) {data = shockMip(data,size);size >>= 1}
    const canvas = makeCanvas(size,size,like)
    const c2 = canvas ? canvas.getContext('2d') as CanvasRenderingContext2D|null : null
    if (!canvas || !c2) return null
    const image = c2.createImageData(size,size)
    image.data.set(data)
    c2.putImageData(image,0,0)
    frames.set(key,canvas)
    return canvas
  }
  return {
    get backend() {return held.run.backend},
    stats:() => held.run.stats(held.users),
    draw(ctx,x,y,radius,age,strength,pose) {
      if (disposed || !(radius > 0) || !Number.isFinite(x+y)) return
      const a = Math.min(1,Math.max(0,age||0)), s = Math.min(1,Math.max(0,strength||0))
      const alpha = s*(1-a)**1.2*Math.min(1,a/.04)
      if (!(alpha > .002)) return
      // The step the age falls on, or the two it falls between, weighted by distance.
      const at = a*SHOCK_STEPS, lo = Math.floor(at), t = at-lo
      const wanted:[number,number][] = t < .02 ? [[lo,1]] : t > .98 ? [[lo+1,1]] : [[lo,1-t],[lo+1,t]]
      const level = shockMipLevel(radius*2*deviceScale(ctx),n)
      const layers:[Canvas,number][] = []
      for (const [step,w] of wanted) {const f = frameAt(step,level,ctx);if (f) layers.push([f,w])}
      if (!layers.length) return
      const turn = pose && Number.isFinite(pose.heading) ? pose.heading! : null
      const slant = pose ? Math.min(1,Math.max(0,pose.obliquity || 0)) : 0
      const posed = turn !== null || slant > 0
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.imageSmoothingEnabled = true
      let ox = x-radius, oy = y-radius
      if (posed) {
        // The frame's own downrange axis (DIRECTION) is carried onto the heading, then stretched along it.
        const e = shockElongation(slant)
        ctx.translate(x,y);ctx.rotate(turn ?? DIRECTION);ctx.scale(e,1/e);ctx.rotate(-DIRECTION)
        ox = -radius;oy = -radius
      }
      for (const [frame,w] of layers) {
        ctx.globalAlpha = alpha*w
        ctx.drawImage(frame as CanvasImageSource,ox,oy,radius*2,radius*2)
      }
      ctx.restore()
    },
    dispose() {
      if (disposed) return
      disposed = true
      frames.clear()
      release(held)
    },
  }
}
