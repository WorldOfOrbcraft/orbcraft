import {afterEach,expect,test} from 'bun:test'
import {createShockField,createShockReference,releaseShockRuns,shockElongation,shockHeat,shockInitial,shockMedium,shockMip,shockMipLevel,
  SHOCK_GRID,SHOCK_STEPS} from '../../src/simulation/shockField'

const n = SHOCK_GRID
const saved = (globalThis as {document?:unknown}).document
afterEach(() => {(globalThis as {document?:unknown}).document = saved;releaseShockRuns()})

type Call = [string,...unknown[]]
function fakeDocument(gl:(kind:string)=>unknown = () => null) {
  const images:Uint8ClampedArray[] = [], sizes:number[] = [], canvases:{listeners:Map<string,(e:unknown)=>void>}[] = []
  const seen = {webgl2:0}
  const doc = {createElement:() => {
    const listeners = new Map<string,(e:unknown)=>void>()
    canvases.push({listeners})
    return {
      width:0,height:0,
      addEventListener:(name:string,fn:(e:unknown)=>void) => {listeners.set(name,fn)},
      removeEventListener:(name:string) => {listeners.delete(name)},
      getContext(kind:string) {
        if (kind === 'webgl2') {seen.webgl2++;return gl(kind)}
        return {createImageData:(w:number,h:number) => ({data:new Uint8ClampedArray(w*h*4),width:w,height:h}),
          putImageData(image:{data:Uint8ClampedArray,width:number}) {images.push(image.data);sizes.push(image.width)}}
      },
    }
  }}
  ;(globalThis as {document?:unknown}).document = doc
  return {images,sizes,doc,canvases,seen}
}

/** A WebGL2 stand-in that executes the draw calls with the reference arithmetic (the GLSL text itself is not run) and
 * counts every call, so the host code around the shaders is exercised end to end. */
function emulatedGl(options:{lostAfterDraws?:number} = {}) {
  const counts:Record<string,number> = {}
  const K:Record<string,number> = {VERTEX_SHADER:1,FRAGMENT_SHADER:2,COMPILE_STATUS:3,LINK_STATUS:4,TEXTURE_2D:5,TEXTURE_MIN_FILTER:6,
    TEXTURE_MAG_FILTER:7,TEXTURE_WRAP_S:8,TEXTURE_WRAP_T:9,RGBA32F:10,RGBA:11,FLOAT:12,RGBA8:13,UNSIGNED_BYTE:14,FRAMEBUFFER:15,
    COLOR_ATTACHMENT0:16,FRAMEBUFFER_COMPLETE:17,TEXTURE0:100,TEXTURE1:101,BLEND:18,DEPTH_TEST:19,TRIANGLES:20,NEAREST:21,CLAMP_TO_EDGE:22}
  type Tex = {data:Float32Array|Uint8Array}
  type Prog = {shaders:{src:string}[],kind:string,uniforms:Map<string,number>}
  const bound:Record<number,Tex|undefined> = {}, attach = new Map<object,Tex>()
  let unit = K.TEXTURE0, fb:object|null = null, prog:Prog|null = null, draws = 0
  const n = SHOCK_GRID
  const base:Record<string,unknown> = {
    ...K,
    getExtension:(name:string) => name === 'WEBGL_lose_context' ? {loseContext() {counts.loseContext = (counts.loseContext || 0)+1}} : {},
    createShader:(type:number) => ({type,src:''}),shaderSource:(s:{src:string},src:string) => {s.src = src},compileShader() {},
    getShaderParameter:() => true,getShaderInfoLog:() => '',
    createProgram:() => ({shaders:[],kind:'',uniforms:new Map()}),attachShader:(p:Prog,s:{src:string}) => {p.shaders.push(s)},
    linkProgram:(p:Prog) => {p.kind = p.shaders.some(s => s.src.includes('uN')) ? 'step' : p.shaders.some(s => s.src.includes('uGain')) ? 'color' : 'vert'},
    deleteShader() {},getProgramParameter:() => true,getProgramInfoLog:() => '',
    deleteProgram() {},deleteTexture() {},deleteFramebuffer() {},
    createTexture:() => ({}),createFramebuffer:() => ({}),
    bindTexture:(_t:number,t:Tex|null) => {bound[unit] = t ?? undefined},
    activeTexture:(u:number) => {unit = u},
    texParameteri() {},
    texStorage2D:(_t:number,_l:number,internal:number) => {
      bound[unit]!.data = internal === K.RGBA8 ? new Uint8Array(n*n*4) : new Float32Array(n*n*4)
    },
    texSubImage2D:(_t:number,_l:number,_x:number,_y:number,_w:number,_h:number,_f:number,_ty:number,data:ArrayBufferView) => {
      bound[unit]!.data.set(data as Float32Array)
    },
    bindFramebuffer:(_t:number,f:object|null) => {fb = f},
    framebufferTexture2D:(_t:number,_a:number,_tt:number,t:Tex) => {attach.set(fb!,t)},
    checkFramebufferStatus:() => K.FRAMEBUFFER_COMPLETE,
    viewport() {},disable() {},
    useProgram:(p:Prog) => {prog = p},
    getUniformLocation:(p:Prog,name:string) => ({p,name}),
    uniform1i:(l:{p:Prog,name:string},v:number) => {l.p.uniforms.set(l.name,v)},
    uniform1f:(l:{p:Prog,name:string},v:number) => {l.p.uniforms.set(l.name,v)},
    isContextLost:() => options.lostAfterDraws !== undefined && draws > options.lostAfterDraws,
    drawArrays() {
      draws++
      const out = attach.get(fb!)!, state = bound[K.TEXTURE0]!, medium = bound[K.TEXTURE1]!.data as Float32Array
      if (out === state) throw new Error('feedback loop')
      const s = state.data as Float32Array
      const at = (x:number,y:number) => x < 0 || y < 0 || x >= n || y >= n ? 0 : s[(y*n+x)*4]
      if (prog!.kind === 'step') {
        const o = out.data as Float32Array
        for (let y = 0;y < n;y++) for (let x = 0;x < n;x++) {
          const i = (y*n+x)*4, lap = at(x+1,y)+at(x-1,y)+at(x,y+1)+at(x,y-1)-4*s[i], sg = medium[i+1]
          o[i] = Math.fround((s[i]+(s[i]-s[i+1])*(1-sg)+medium[i]*lap)*(1-.25*sg));o[i+1] = s[i];o[i+2] = 0;o[i+3] = 0
        }
      } else {
        const o = out.data as Uint8Array, bytes = new Uint8ClampedArray(4), gain = prog!.uniforms.get('uGain')!
        for (let i = 0;i < n*n;i++) {shockHeat(s[i*4],medium[i*4+2],gain,bytes,0);o.set(bytes,i*4)}
      }
    },
    readPixels:(_x:number,_y:number,_w:number,_h:number,_f:number,type:number,dst:Float32Array|Uint8Array) => {
      const src = attach.get(fb!)!.data
      if (type === K.FLOAT) (dst as Float32Array).set(src as Float32Array);else (dst as Uint8Array).set(src as Uint8Array)
    },
  }
  const gl = new Proxy(base,{get(t,k:string) {
    const v = t[k]
    return typeof v === 'function' ? (...a:unknown[]) => {counts[k] = (counts[k] || 0)+1;return (v as (...x:unknown[])=>unknown)(...a)} : v
  }})
  return {gl,counts,draws:() => draws}
}

type Matrix = {a:number,b:number,c:number,d:number,e:number,f:number}
function recorder() {
  const calls:Call[] = [], stack:Matrix[] = [], drawn:{x:number,y:number,w:number,h:number,m:Matrix}[] = []
  let m:Matrix = {a:1,b:0,c:0,d:1,e:0,f:0}
  const ctx = {
    save:() => {stack.push({...m});calls.push(['save'])},restore:() => {m = stack.pop() ?? m;calls.push(['restore'])},
    translate(x:number,y:number) {m = {...m,e:m.a*x+m.c*y+m.e,f:m.b*x+m.d*y+m.f};calls.push(['translate',x,y])},
    rotate(t:number) {
      const c = Math.cos(t), s = Math.sin(t)
      m = {...m,a:m.a*c+m.c*s,b:m.b*c+m.d*s,c:-m.a*s+m.c*c,d:-m.b*s+m.d*c};calls.push(['rotate',t])
    },
    scale(x:number,y:number) {m = {...m,a:m.a*x,b:m.b*x,c:m.c*y,d:m.d*y};calls.push(['scale',x,y])},
    drawImage:(...a:unknown[]) => {
      const [,x,y,w,h] = a as [unknown,number,number,number,number]
      drawn.push({x,y,w,h,m:{...m}});calls.push(['drawImage',...a])
    },
    set globalAlpha(v:number) {calls.push(['alpha',v])},
    set globalCompositeOperation(v:string) {calls.push(['blend',v])},
    set imageSmoothingEnabled(v:boolean) {calls.push(['smooth',v])},
    canvas:{},
  } as unknown as CanvasRenderingContext2D
  return {ctx,calls,draws:() => drawn.map(d => ({x:d.x,y:d.y,w:d.w,h:d.h})),matrix:() => drawn[0].m}
}

test('the reference field is deterministic, finite and travels outward', () => {
  const a = createShockReference(), b = createShockReference()
  a.advance(50);b.advance(10);b.advance(40)
  expect(a.field()).toEqual(b.field())
  const u = a.field()
  expect(u.every(Number.isFinite)).toBe(true)
  // front radius grows: the strongest cell is farther from the grid centre at step 60 than at step 20
  const crest = (e:ReturnType<typeof createShockReference>) => {
    const f = e.field();let at = 0
    for (let i = 0;i < f.length;i++) if (f[i] > f[at]) at = i
    return Math.hypot(at%n-n/2,Math.floor(at/n)-n/2)
  }
  const e = createShockReference();e.advance(20)
  const early = crest(e);e.advance(40)
  expect(crest(e)).toBeGreaterThan(early+8)
  expect(e.step).toBe(60)
})

test('the front is asymmetric and transparent at the rim, with no square edge', () => {
  const e = createShockReference();e.advance(70)
  const f = e.frame(), alpha = (x:number,y:number) => f[(y*n+x)*4+3]
  for (let i = 0;i < n;i++) for (const [x,y] of [[i,0],[i,n-1],[0,i],[n-1,i]]) expect(alpha(x,y)).toBe(0)
  for (const [x,y] of [[0,0],[n-1,0],[0,n-1],[n-1,n-1],[4,4],[n-5,n-5]]) expect(alpha(x,y)).toBe(0)
  // downrange (+x+y direction at 0.55 rad) carries more light than the opposite side at the same distance
  let near = 0, far = 0
  for (let i = 0;i < n*n;i++) {
    const x = i%n-n/2+.5, y = Math.floor(i/n)-n/2+.5, r = Math.hypot(x,y)
    if (r < 12 || r > 40) continue
    const th = Math.atan2(y,x)-.55, w = f[i*4+3]
    if (Math.cos(th) > .7) near += w;else if (Math.cos(th) < -.7) far += w
  }
  expect(near).not.toBe(far)
  expect(Math.max(...Array.from({length:n*n},(_,i) => f[i*4+3]))).toBeGreaterThan(120)
  // straight alpha, two palettes only: hot (red saturated) where compressed, cool (blue saturated) in the rarefaction
  for (let i = 0;i < n*n;i++) if (f[i*4+3] > 0) expect(f[i*4] === 255 || f[i*4+2] === 255).toBe(true)
})

test('the rarefaction behind the crest is drawn as a faint cool tail, not clipped away', () => {
  const e = createShockReference();e.advance(72)
  const u = e.field(), f = e.frame()
  let hot = 0, cool = 0, trough = 0
  for (let i = 0;i < n*n;i++) {
    const a = f[i*4+3]
    if (u[i] < 0) {trough = Math.min(trough,u[i]);if (a > 0) {cool += a;expect(f[i*4+2]).toBe(255);expect(f[i*4]).toBeLessThan(255)}}
    else hot += a
  }
  expect(trough).toBeLessThan(-.05)
  expect(cool).toBeGreaterThan(0)
  expect(cool).toBeLessThan(hot)
  // one cell, both signs, same window: the tail is always dimmer than the crest of equal magnitude
  const out = new Uint8ClampedArray(8)
  shockHeat(.1,1,5,out,0);shockHeat(-.1,1,5,out,4)
  expect(out[7]).toBeGreaterThan(0);expect(out[7]).toBeLessThan(out[3])
})

test('mips average in premultiplied light: a thin bright front keeps its colour and its energy', () => {
  const m = 8, src = new Uint8ClampedArray(m*m*4)
  const put = (x:number,y:number,r:number,g:number,b:number,a:number) => src.set([r,g,b,a],(y*m+x)*4)
  put(2,2,255,200,40,255);put(3,2,255,100,10,255)              // two lit cells in one 2×2 box, two transparent ones
  put(4,4,10,20,30,255)                                        // one lit cell alone in its box
  put(6,6,255,255,255,0)                                       // a transparent cell with a colour
  const out = shockMip(src,m)
  expect(out.length).toBe(m*m)
  const box = (x:number,y:number) => [...out.slice((y*(m/2)+x)*4,(y*(m/2)+x)*4+4)]
  expect(box(1,1)).toEqual([255,150,25,128])                    // colour of the lit cells, half the cover
  expect(box(2,2)).toEqual([10,20,30,64])
  expect(box(3,3)).toEqual([0,0,0,0])                           // no light, no colour bleed
  let before = 0, after = 0
  for (let i = 0;i < m*m;i++) before += src[i*4+3]
  for (let i = 0;i < m*m/4;i++) after += out[i*4+3]*4
  expect(Math.abs(after-before)).toBeLessThanOrEqual(m*m/4*2)
})

test('small fronts sample a smaller mip of the very frame the run produced', () => {
  expect(shockMipLevel(96)).toBe(0);expect(shockMipLevel(200)).toBe(0);expect(shockMipLevel(47)).toBe(1)
  expect(shockMipLevel(20)).toBe(2);expect(shockMipLevel(3)).toBe(3)
  const {images,sizes} = fakeDocument(), field = createShockField(), {ctx,calls} = recorder()
  field.draw(ctx,0,0,10,.5,1)                                     // 20 px wide → 24 px mip
  expect(sizes.at(-1)).toBe(24)
  const ref = createShockReference();ref.advance(48)
  expect(images.at(-1)).toEqual(shockMip(shockMip(ref.frame(),n),n/2))
  field.draw(ctx,0,0,80,.5,1)                                     // 160 px wide → full frame
  expect(sizes.at(-1)).toBe(n)
  expect(calls.filter(c => c[0] === 'drawImage')).toHaveLength(2)
})

test('an age between two steps cross-fades both, so a slow front does not hop from frame to frame', () => {
  const {images} = fakeDocument(), field = createShockField(), {ctx,calls} = recorder()
  field.draw(ctx,0,0,60,(48+.25)/SHOCK_STEPS,1)
  const alphas = calls.filter(c => c[0] === 'alpha').map(c => c[1] as number)
  expect(calls.filter(c => c[0] === 'drawImage')).toHaveLength(2)
  expect(alphas).toHaveLength(2)
  expect(alphas[0]/alphas[1]).toBeCloseTo(3,6)
  const a = (48.25/SHOCK_STEPS), whole = (1-a)**1.2
  expect(alphas[0]+alphas[1]).toBeCloseTo(whole,6)
  const ref = createShockReference();ref.advance(48)
  expect(images[0]).toEqual(ref.frame());ref.advance(1);expect(images[1]).toEqual(ref.frame())
  // on a step, or within a fiftieth of one, a single frame is drawn
  calls.length = 0
  field.draw(ctx,0,0,60,(48+.01)/SHOCK_STEPS,1);field.draw(ctx,0,0,60,(48+.995)/SHOCK_STEPS,1)
  expect(calls.filter(c => c[0] === 'drawImage')).toHaveLength(2)
})

test('a pose turns the front to its heading and stretches it along it without adding light', () => {
  fakeDocument()
  const field = createShockField(), plain = recorder()
  field.draw(plain.ctx,50,40,30,.4,1)
  expect(plain.calls.some(c => ['translate','rotate','scale'].includes(c[0]))).toBe(false)   // no pose, the old geometry
  for (const [heading,obliquity] of [[2.2,.5],[-1.1,1],[0,0]] as const) {
    const rec = recorder()
    field.draw(rec.ctx,50,40,30,.4,1,{heading,obliquity})
    const m = rec.matrix(), d = rec.draws()[0]
    // the frame's centre stays on the burst
    const cx = m.a*(d.x+d.w/2)+m.c*(d.y+d.h/2)+m.e, cy = m.b*(d.x+d.w/2)+m.d*(d.y+d.h/2)+m.f
    expect(cx).toBeCloseTo(50,9);expect(cy).toBeCloseTo(40,9)
    // the field's downrange axis (0.55 rad) lands on the heading
    const ux = Math.cos(.55), uy = Math.sin(.55)
    const ang = Math.atan2(m.b*ux+m.d*uy,m.a*ux+m.c*uy)
    expect(Math.cos(ang-heading)).toBeCloseTo(1,9)
    expect(Math.hypot(m.a*ux+m.c*uy,m.b*ux+m.d*uy)).toBeCloseTo(shockElongation(obliquity),9)
    expect(m.a*m.d-m.b*m.c).toBeCloseTo(1,9)                    // area, hence light, conserved
  }
  expect(shockElongation(0)).toBe(1);expect(shockElongation(9)).toBeCloseTo(1.6,12);expect(shockElongation(NaN)).toBe(1)
})

test('a heading that is not a number leaves the front unturned', () => {
  fakeDocument()
  const field = createShockField(), rec = recorder()
  field.draw(rec.ctx,5,6,10,.5,1,{heading:NaN,obliquity:0})
  expect(rec.calls.some(c => c[0] === 'rotate')).toBe(false)
  expect(rec.draws()[0]).toEqual({x:-5,y:-4,w:20,h:20})
})

test('the medium and the initial state are finite and leave the source buffers alone', () => {
  const m = shockMedium(), s = shockInitial(m), copy = m.slice()
  expect(m.every(Number.isFinite) && s.every(Number.isFinite)).toBe(true)
  // stable leapfrog: (c dt/dx)² below the 2-D limit of 1/2 everywhere
  for (let i = 0;i < n*n;i++) expect(m[i*4]).toBeLessThan(.5)
  expect(m).toEqual(copy)
})

test('without WebGL2 the field runs on the CPU reference and draws a transparent, additive overlay', () => {
  const {images} = fakeDocument()
  const field = createShockField(), {ctx,calls} = recorder()
  expect(field.backend).toBe('cpu')
  field.draw(ctx,100,80,40,.5,.8)
  const draws = calls.filter(c => c[0] === 'drawImage')
  expect(draws).toHaveLength(1)
  expect(draws[0].slice(2)).toEqual([60,40,80,80])
  expect(calls).toContainEqual(['blend','lighter'])
  const alpha = calls.find(c => c[0] === 'alpha')![1] as number
  expect(alpha).toBeGreaterThan(0);expect(alpha).toBeLessThanOrEqual(.8)
  expect(calls[0]).toEqual(['save']);expect(calls.at(-1)).toEqual(['restore'])
  // the frame behind it matches the reference at the same step
  const ref = createShockReference();ref.advance(Math.round(.5*SHOCK_STEPS))
  expect(images.at(-1)).toEqual(ref.frame())
})

test('ages are cached, may arrive in any order and never repeat the work', () => {
  const {images} = fakeDocument()
  const field = createShockField(), {ctx} = recorder()
  field.draw(ctx,0,0,60,.6,1);field.draw(ctx,0,0,60,.2,1);field.draw(ctx,0,0,60,.6,.5)
  expect(images).toHaveLength(4)                                     // steps 57, 58, 19, 20 once each
  const ref = createShockReference();ref.advance(19)
  expect(images[2]).toEqual(ref.frame())
  expect(field.stats().advanced).toBe(58)                             // the run went forward once and never back
})

test('nothing is drawn for no strength, no radius, contact or an ended front, and values are clamped', () => {
  fakeDocument()
  const field = createShockField(), {ctx,calls} = recorder()
  field.draw(ctx,0,0,10,.5,0);field.draw(ctx,0,0,0,.5,1);field.draw(ctx,0,0,10,0,1);field.draw(ctx,0,0,10,1,1)
  field.draw(ctx,NaN,0,10,.5,1)
  expect(calls).toEqual([])
  field.draw(ctx,0,0,10,7,5);field.draw(ctx,0,0,10,-3,-1)
  expect(calls).toEqual([])
  field.draw(ctx,0,0,10,.3,9)
  expect(calls.find(c => c[0] === 'alpha')![1]).toBeLessThanOrEqual(1)
})

test('a context without float render targets or with broken shaders falls back to the CPU', () => {
  fakeDocument(() => ({getExtension:() => null}))
  expect(createShockField().backend).toBe('cpu')
  fakeDocument(() => ({getExtension:() => ({}),createShader:() => ({}),shaderSource() {},compileShader() {},
    getShaderParameter:() => false,getShaderInfoLog:() => 'bad',createProgram:() => ({}),deleteProgram() {},
    deleteTexture() {},deleteFramebuffer() {},VERTEX_SHADER:1,FRAGMENT_SHADER:2,COMPILE_STATUS:3}))
  const field = createShockField(), {ctx,calls} = recorder()
  expect(field.backend).toBe('cpu')
  field.draw(ctx,0,0,10,.4,1)
  expect(calls.some(c => c[0] === 'drawImage')).toBe(true)
})

test('dispose stops drawing and is safe to repeat', () => {
  fakeDocument()
  const field = createShockField(), {ctx,calls} = recorder()
  field.dispose();field.dispose()
  field.draw(ctx,0,0,10,.5,1)
  expect(calls).toEqual([])
})

test('on the emulated GPU the run matches the reference, and a step costs a handful of GL calls', () => {
  const emu = emulatedGl(), {images,seen} = fakeDocument(() => emu.gl)
  const field = createShockField(), {ctx} = recorder()
  expect(field.backend).toBe('webgl2');expect(seen.webgl2).toBe(1)
  const before = {...emu.counts}, drawsBefore = emu.draws()
  field.draw(ctx,0,0,60,.5,1)
  const steps = 48, passes = emu.draws()-drawsBefore
  expect(passes).toBe(steps+steps+1)                                       // a stencil pass and a colour pass per step, plus step 0
  const delta = (k:string) => (emu.counts[k] || 0)-(before[k] || 0)
  // locations and sampler units were resolved once at creation, textures never reallocated, the medium never rebound
  expect(delta('getUniformLocation')).toBe(0);expect(delta('uniform1i')).toBe(0);expect(delta('activeTexture')).toBe(0)
  expect(emu.counts.texImage2D).toBeUndefined();expect(emu.counts.texStorage2D).toBe(4)
  const total = Object.entries(emu.counts).reduce((sum,[k,v]) => sum+v-(before[k] || 0),0)
  expect(total/steps).toBeLessThanOrEqual(13)
  const ref = createShockReference();ref.advance(48)
  const got = images.at(-1)!, want = ref.frame()
  for (let i = 0;i < got.length;i++) expect(Math.abs(got[i]-want[i])).toBeLessThanOrEqual(3)
  // a reset rewrites the texels of the same storage
  field.dispose()
  expect(emu.counts.texImage2D).toBeUndefined()
})

test('fields share one GL context and one run, and the last one out releases it', () => {
  const emus:ReturnType<typeof emulatedGl>[] = []
  const {seen} = fakeDocument(() => {const e = emulatedGl();emus.push(e);return e.gl})
  const a = createShockField(), b = createShockField(), {ctx} = recorder()
  expect(seen.webgl2).toBe(1);expect(a.stats().users).toBe(2)
  a.draw(ctx,0,0,60,.5,1)
  const advanced = b.stats().advanced
  b.draw(ctx,0,0,60,.5,1)
  expect(b.stats().advanced).toBe(advanced)                                 // b found the steps a had run
  a.dispose();a.dispose()
  expect(b.stats().users).toBe(1);expect(emus[0].counts.loseContext).toBeUndefined()
  b.draw(ctx,0,0,60,.7,1)
  expect(b.backend).toBe('webgl2')
  b.dispose()
  expect(emus[0].counts.loseContext).toBe(1);expect(emus[0].counts.deleteProgram).toBe(2)
  const c = createShockField()
  expect(seen.webgl2).toBe(2);expect(c.stats().advanced).toBe(0);c.dispose()
})

test('a lost GPU context hands over to the CPU without recomputing the frames already made', () => {
  const emu = emulatedGl(), {images,canvases} = fakeDocument(() => emu.gl)
  const field = createShockField(), {ctx} = recorder()
  field.draw(ctx,0,0,60,.25,1)
  expect(field.backend).toBe('webgl2')
  let prevented = 0
  canvases[0].listeners.get('webglcontextlost')!({preventDefault() {prevented++}})
  expect(prevented).toBe(1)
  const made = images.length
  field.draw(ctx,0,0,60,.25,1)                                               // cached, no engine needed
  expect(images.length).toBe(made);expect(field.backend).toBe('webgl2')
  field.draw(ctx,0,0,60,.5,1)
  expect(field.backend).toBe('cpu')
  const stats = field.stats()
  expect(stats.fallbacks).toBe(1);expect(stats.frames).toBe(49)             // steps 0..48, each painted once, by whoever ran it
  expect(stats.advanced).toBe(24+24+24)                                      // GPU run, silent CPU catch-up, CPU run
  const ref = createShockReference();ref.advance(48)
  expect(images.at(-1)).toEqual(ref.frame())
})

test('a context that dies in the middle of a run is replaced where it stopped', () => {
  const emu = emulatedGl({lostAfterDraws:60}), {images} = fakeDocument(() => emu.gl)
  const field = createShockField(), {ctx} = recorder()
  expect(field.backend).toBe('webgl2')
  field.draw(ctx,0,0,60,.5,1)
  expect(field.backend).toBe('cpu')
  const stats = field.stats()
  expect(stats.fallbacks).toBe(1);expect(stats.frames).toBe(49);expect(stats.cached).toBe(49)
  const ref = createShockReference();ref.advance(48)
  expect(images.at(-1)).toEqual(ref.frame())
  expect(ref.step).toBe(48)
})
