import {afterEach,expect,test} from 'bun:test'
import type {OrbitalImpact} from '../../src/simulation/collisions'
import {releaseShockRuns,shockElongation} from '../../src/simulation/shockField'
import {shockLayer} from '../../src/simulation/shockLayer'

const saved = (globalThis as {document?:unknown}).document
afterEach(() => {(globalThis as {document?:unknown}).document = saved;releaseShockRuns()})

type Matrix = {a:number,b:number,c:number,d:number,e:number,f:number}
type Drawn = {x:number,y:number,w:number,h:number,m:Matrix,alpha:number}

function setup(canvas:Record<string,unknown> = {width:1000,height:1000,dataset:{}}) {
  ;(globalThis as {document?:unknown}).document = {createElement:() => ({width:0,height:0,
    getContext:(kind:string) => kind === 'webgl2' ? null : {createImageData:(w:number,h:number) => ({data:new Uint8ClampedArray(w*h*4)}),putImageData() {}},
  })}
  const drawn:Drawn[] = [], stack:Matrix[] = [], rotations:number[] = []
  let m:Matrix = {a:1,b:0,c:0,d:1,e:0,f:0}, alpha = 1
  const ctx = {
    save:() => {stack.push({...m})},restore:() => {m = stack.pop() ?? m},
    translate(x:number,y:number) {m = {...m,e:m.a*x+m.c*y+m.e,f:m.b*x+m.d*y+m.f}},
    rotate(t:number) {
      rotations.push(t)
      const c = Math.cos(t), s = Math.sin(t)
      m = {...m,a:m.a*c+m.c*s,b:m.b*c+m.d*s,c:-m.a*s+m.c*c,d:-m.b*s+m.d*c}
    },
    scale(x:number,y:number) {m = {...m,a:m.a*x,b:m.b*x,c:m.c*y,d:m.d*y}},
    drawImage:(_f:unknown,x:number,y:number,w:number,h:number) => {drawn.push({x,y,w,h,m:{...m},alpha})},
    set globalAlpha(v:number) {alpha = v},set globalCompositeOperation(_v:string) {},set imageSmoothingEnabled(_v:boolean) {},
    canvas,
  } as unknown as CanvasRenderingContext2D
  /** Where the frame's centre landed, and where its downrange axis points (angle) and how long it got (stretch). */
  const placed = (d:Drawn) => {
    const u = Math.cos(.55), v = Math.sin(.55), cx = d.x+d.w/2, cy = d.y+d.h/2
    const ax = d.m.a*u+d.m.c*v, ay = d.m.b*u+d.m.d*v
    return {x:d.m.a*cx+d.m.c*cy+d.m.e,y:d.m.b*cx+d.m.d*cy+d.m.f,heading:Math.atan2(ay,ax),stretch:Math.hypot(ax,ay)}
  }
  return {ctx,drawn,rotations,placed,reset:() => {drawn.length = 0}}
}

const body = (id:number,mass:number,vx:number,vy:number,vz?:number) => ({id,x:0,y:0,vx,vy,vz,mass,radius:1})
function hit(a:ReturnType<typeof body>,b:ReturnType<typeof body>,speed:number,normalSpeed:number,x=0,y=0) {
  return {a:a.id,b:b.id,x,y,speed,energy:1,fragments:[],incoming:[a,b],kind:'shatter',normalSpeed,time:0} as unknown as OrbitalImpact
}
const K = 20                      // pixels per world unit
const flat = (p:{x:number,y:number,z?:number}) => ({x:p.x*K,y:p.y*K})
const unit = () => K
/** The distinct world x positions drawn (a front between two steps draws twice). */
const xs = (t:ReturnType<typeof setup>) => [...new Set(t.drawn.map(d => Math.round(t.placed(d).x/K)))].sort((p,q) => p-q)
const SPEED = 10, LIFE = .2       // life = 2·radius/normalSpeed for radius 1 at normal speed 10

test('shock culling uses the logical viewport independently of backing resolution',()=>{
  const layer=shockLayer(),t=setup()
  layer.add(hit(body(1,10,0,0),body(2,1,SPEED,0),SPEED,SPEED,12,2),0,1,1,.1)
  layer.draw(t.ctx,LIFE/2,flat,unit,{width:100,height:100})
  expect(t.drawn).toHaveLength(0)
  layer.draw(t.ctx,LIFE/2,flat,unit,{width:300,height:100})
  expect(t.drawn.length).toBeGreaterThan(0)
  layer.dispose()
})

test('the front is turned downrange along the lighter body’s motion and stretched by how slanted the hit was', () => {
  const heavy = body(1,10,0,0), light = body(2,1,SPEED,0)
  const layer = shockLayer(), t = setup()
  layer.add(hit(heavy,light,SPEED,SPEED),0,1,1,.1)
  layer.draw(t.ctx,LIFE/2,flat,unit)
  let p = t.placed(t.drawn[0])
  expect(Math.cos(p.heading)).toBeCloseTo(1,9);expect(p.stretch).toBeCloseTo(1,9)   // head-on: turned, not stretched
  // the same physical contact with the bodies listed the other way round keeps its heading; a glancing one (cos 60°)
  // is stretched by 1.3; and when the light body comes from the other side the front turns the other way
  t.reset();layer.clear()
  layer.add(hit(light,heavy,SPEED,SPEED/2),0,1,1,.1)
  layer.draw(t.ctx,LIFE/2,flat,unit)
  p = t.placed(t.drawn[0])
  expect(Math.cos(p.heading)).toBeCloseTo(1,9);expect(Math.sin(p.heading)).toBeCloseTo(0,9)
  expect(p.stretch).toBeCloseTo(shockElongation(.5),9)
  t.reset();layer.clear()
  layer.add(hit(heavy,body(3,1,-SPEED,0),SPEED,SPEED),0,1,1,.1)
  layer.draw(t.ctx,LIFE/2,flat,unit)
  expect(Math.cos(t.placed(t.drawn[0]).heading)).toBeCloseTo(-1,9)
  expect(t.drawn[0].m.a*t.drawn[0].m.d-t.drawn[0].m.b*t.drawn[0].m.c).toBeCloseTo(1,9)
})

test('a downrange direction along the line of sight neither turns nor stretches the front', () => {
  const heavy = body(1,10,0,0,0), light = body(2,1,0,0,SPEED)
  const layer = shockLayer(), t = setup()
  layer.add(hit(heavy,light,SPEED,SPEED/4),0,1,1,.1)
  layer.draw(t.ctx,LIFE/2,flat,unit)                       // the screen drops z: the heading collapses to a point
  expect(t.drawn).toHaveLength(1)
  expect(t.rotations).toEqual([])
  expect(t.drawn[0].m).toEqual({a:1,b:0,c:0,d:1,e:0,f:0})
  // seen obliquely it comes back, foreshortened: only part of the slant shows
  t.reset()
  layer.draw(t.ctx,LIFE/2,p => ({x:p.x*K,y:(p.y+(p.z ?? 0)*.5)*K}),unit)
  const p = t.placed(t.drawn[0])
  expect(p.stretch).toBeGreaterThan(1);expect(p.stretch).toBeLessThan(shockElongation(.75))
})

test('a finished front is skipped, not dropped: a replay that rewinds the clock sees it again', () => {
  const layer = shockLayer(), t = setup()
  layer.add(hit(body(1,1,-5,0),body(2,1,5,0),SPEED,SPEED),1,1,1,.1)
  layer.draw(t.ctx,1+LIFE/2,flat,unit)
  expect(t.drawn).toHaveLength(1)
  t.reset()
  layer.draw(t.ctx,3,flat,unit);layer.draw(t.ctx,.5,flat,unit)          // long over; not yet begun
  expect(t.drawn).toHaveLength(0);expect(layer.active()).toBe(1)
  layer.draw(t.ctx,1+LIFE/2,flat,unit)
  expect(t.drawn).toHaveLength(1)
  layer.clear();expect(layer.active()).toBe(0)
})

test('the same contact fed again keeps one front, and a cascade at one place lights that front together', () => {
  const a = body(1,1,-5,0), b = body(2,1,5,0)
  const alphaOf = (adds:[number,number][]) => {
    const layer = shockLayer(), t = setup()
    for (const [power,start] of adds) layer.add(hit(a,b,SPEED,SPEED),start,1,power,.1)
    layer.draw(t.ctx,.1,flat,unit)
    return {alpha:t.drawn.reduce((s,d) => s+d.alpha,0),slots:layer.active()}
  }
  const single = alphaOf([[.5,0]])
  expect(alphaOf([[.5,0],[.5,0]])).toEqual(single)                         // a replay: refreshed, not doubled
  const cascade = alphaOf([[.5,0],[.5,.002]])
  expect(cascade.slots).toBe(1)
  expect(cascade.alpha/single.alpha).toBeCloseTo(.75/.5,1)                // 1 − (1 − .5)² of the light, in one front
  // far apart, or far apart in time, they stay separate
  const apart = shockLayer();setup()
  apart.add(hit(a,b,SPEED,SPEED,0,0),0,1,.5,.1);apart.add(hit(a,b,SPEED,SPEED,50,0),0,1,.5,.1);apart.add(hit(a,b,SPEED,SPEED,0,0),.1,1,.5,.1)
  expect(apart.active()).toBe(3)
})

test('a full layer gives up the front with the least light left, not the oldest', () => {
  const a = body(1,1,-5,0), b = body(2,1,5,0), layer = shockLayer(), t = setup()
  const at = (x:number,power:number) => layer.add(hit(a,b,SPEED,SPEED,x,0),0,1,power,.1)
  at(0,.9);at(10,.2);at(20,.9);at(30,.9)
  layer.draw(t.ctx,.02,flat,unit)
  expect(xs(t)).toEqual([0,10,20,30])
  t.reset()
  at(40,.5)
  expect(layer.active()).toBe(4)
  layer.draw(t.ctx,.02,flat,unit)
  expect(xs(t)).toEqual([0,20,30,40])
  // and an already finished one goes before any still running
  t.reset()
  const late = shockLayer();late.add(hit(a,b,SPEED,SPEED,0,0),0,1,1,.1);late.add(hit(a,b,SPEED,SPEED,10,0),5,1,.3,.1)
  late.draw(t.ctx,5.02,flat,unit)                                           // the first is over, the second just begun
  late.add(hit(a,b,SPEED,SPEED,20,0),5.01,1,.2,.1);late.add(hit(a,b,SPEED,SPEED,30,0),5.01,1,.2,.1);late.add(hit(a,b,SPEED,SPEED,40,0),5.01,1,.2,.1)
  t.reset();late.draw(t.ctx,5.03,flat,unit)
  expect(xs(t)).toEqual([10,20,30,40])
})

test('the backend is written to the canvas once, and a canvas without a dataset does not break drawing', () => {
  let writes = 0, value:string|undefined
  const dataset = {get shockBackend() {return value},set shockBackend(v:string|undefined) {writes++;value = v}}
  const layer = shockLayer(), t = setup({width:1000,height:1000,dataset})
  layer.add(hit(body(1,1,-5,0),body(2,1,5,0),SPEED,SPEED),0,1,1,.1)
  layer.draw(t.ctx,.02,flat,unit);layer.draw(t.ctx,.05,flat,unit);layer.draw(t.ctx,.08,flat,unit)
  expect(value).toBe('cpu');expect(writes).toBe(1)
  const bare = shockLayer(), u = setup({width:1000,height:1000})              // an offscreen canvas has no dataset
  bare.add(hit(body(1,1,-5,0),body(2,1,5,0),SPEED,SPEED),0,1,1,.1)
  expect(() => bare.draw(u.ctx,.05,flat,unit)).not.toThrow()
  expect(u.drawn.length).toBeGreaterThan(0)
  layer.dispose();bare.dispose()
})
