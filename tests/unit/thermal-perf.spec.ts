// The row-skipping heat transport must equal the sweep over every edge bit for bit (docs/thermal-perf.md).
// `reference` below is thermal.ts before that change, kept verbatim apart from its imports.
import {expect, test} from 'bun:test'
import {STEFAN_BOLTZMANN} from '../../src/physics/contract'
import {createForceGrid, type ForceGrid} from '../../src/simulation/planetForces/grid'
import {MIXED_DEPTH_M, materialModel, type PlanetMaterial, type PlanetMaterialModel} from '../../src/simulation/planetForces/materials'
import {createThermalLayer} from '../../src/simulation/planetForces/thermal'

function reference(g:ForceGrid, model:PlanetMaterialModel) {
  const EMISSIVITY = .95, CONVECTION_W_M2K = 15, AIR_SEA_W_M2K = 40
  const MAX_HEAT_STEPS = 16
  const {W,H,N,northM,stride,dxE,faceCos,meanCos} = g
  const gas = model.globalFluid
  const sea = model.fluid === 'water'
  const mixed = sea ? MIXED_DEPTH_M.water : model.fluid === 'lava' ? MIXED_DEPTH_M.lava : 0
  const T = model.surfaceTempK, T4 = T ** 4, scale = model.heatScaleK
  const emissivity = EMISSIVITY * STEFAN_BOLTZMANN
  const backgroundRate = 4 * emissivity * T ** 3
  const convection = model.air ? CONVECTION_W_M2K : 0
  const boilCap = sea ? (373.15 - T) / scale : Infinity
  const south = new Float64Array(H), north = new Float64Array(H)
  for (let y=1;y<H;y++) {
    south[y] = faceCos[y]/(northM*meanCos[y])
    north[y] = faceCos[y]/(northM*meanCos[y-1])
  }
  function advect(seconds:number, heat:Float32Array, scratch:Float32Array, wet:Uint8Array,
    depth:Float32Array, u:Float32Array, v:Float32Array) {
    if ((!mixed && !gas) || !(seconds>0)) return
    let vmax = 0
    for (let i=0;i<N;i++) {
      if (!gas && !wet[i]) continue
      const a = Math.max(Math.abs(u[i]),Math.abs(v[i]))
      if (a>vmax) vmax=a
    }
    if (!(vmax>1e-6)) return
    const steps = Math.ceil(2 * seconds * vmax * (1/g.minDx + 1/northM))
    const n = Math.min(MAX_HEAT_STEPS, Math.max(1, steps)), dt = seconds/n
    const limited = steps > MAX_HEAT_STEPS
    for (let s=0;s<n;s++) {
      scratch.set(heat)
      for (let y=0;y<H;y++) {
        const row=y*W, k=stride[y], c=dt/dxE[y]
        for (let x=0;x<W;x++) {
          const i=row+x, e=x+k<W ? i+k : i+k-W
          const U = gas ? .5*(u[i]+u[e]) : wet[i] && wet[e] ? u[i] : 0
          if (U===0) continue
          let fraction=U*c
          if (limited) fraction=Math.max(-.25,Math.min(.25,fraction))
          const flux = fraction * (U>0 ? heat[i] : heat[e])
          if (flux===0) continue
          const a = gas ? 1 : Math.min(mixed,depth[i]), b = gas ? 1 : Math.min(mixed,depth[e])
          scratch[i] -= a>b ? flux*(b/a) : flux
          scratch[e] += b>a ? flux*(a/b) : flux
        }
        if (!y) continue
        const sa=south[y], na=north[y]
        for (let x=0;x<W;x++) {
          const i=row+x, j=i-W
          const V = gas ? .5*(v[i]+v[j]) : wet[i] && wet[j] ? v[i] : 0
          if (V===0) continue
          let distance=V*dt
          if (limited) distance=Math.max(-.25/na,Math.min(.25/sa,distance))
          const flux = distance * (V>0 ? heat[i] : heat[j])
          if (flux===0) continue
          const a = gas ? 1 : Math.min(mixed,depth[i]), b = gas ? 1 : Math.min(mixed,depth[j])
          scratch[i] -= (a>b ? flux*(b/a) : flux)*sa
          scratch[j] += (b>a ? flux*(a/b) : flux)*na
        }
      }
      heat.set(scratch)
    }
  }
  function exchange(seconds:number, heat:Float32Array, wet:Uint8Array, depth:Float32Array, fresh?:Float32Array) {
    let peak = 0
    for (let i=0;i<N;i++) {
      let t=heat[i]
      const thickness=fresh?.[i] ?? 0
      if (!t && !thickness) {
        if (t!==t) heat[i]=0
        continue
      }
      if (!Number.isFinite(t)) t=0
      const liquid = mixed>0 && wet[i] && depth[i]>0
      const capacity = liquid ? model.fluidHeatCapacity*Math.min(1,depth[i]/mixed) : model.layerHeatCapacity
      if (liquid && t>boilCap) t=boilCap
      const dK=t*scale
      const loss = liquid && sea
        ? AIR_SEA_W_M2K*Math.exp(Math.min(.06*Math.max(dK,0),8))
        : (dK>0 ? emissivity*((T+dK)**4-T4)/dK : backgroundRate) + (liquid ? 0 : convection)
      const mix = thickness>0 ? thickness*model.layerHeatCapacity/capacity : 0
      t=(t+mix)/(1+mix+seconds*(loss/capacity))
      if (liquid && t>boilCap) t=boilCap
      if (t>1) t=1
      if (Math.abs(t)<1e-4) t=0
      heat[i]=t
      peak=Math.max(peak,Math.abs(t))
    }
    return peak
  }
  return {boilCap,advect,exchange}
}

interface State {heat:Float32Array; scratch:Float32Array; wet:Uint8Array; depth:Float32Array; u:Float32Array; v:Float32Array; fresh?:Float32Array}
const RADIUS:Record<PlanetMaterial,number> = {ocean:6371008.8, rock:3389500, ice:2634100, magma:6371008.8, gas:69911e3, star:695700e3}
const DEG = Math.PI/180
const lonOf = (g:ForceGrid, x:number) => -180+(x+.5)*360/g.W
const latOf = (g:ForceGrid, y:number) => 90-(y+.5)*180/g.H
const bitsTo = (b:number) => new Float32Array(new Uint32Array([b]).buffer)[0]

function world(g:ForceGrid, speed:number, global:boolean, column?:(x:number,y:number)=>number):State {
  const s:State = {heat:new Float32Array(g.N), scratch:new Float32Array(g.N).fill(.123), wet:new Uint8Array(g.N),
    depth:new Float32Array(g.N), u:new Float32Array(g.N), v:new Float32Array(g.N)}
  for (let y=0;y<g.H;y++) for (let x=0;x<g.W;x++) {
    const i=y*g.W+x, lon=lonOf(g,x)*DEG, lat=latOf(g,y)*DEG
    const ground = Math.sin(2*lon+1)*Math.cos(3*lat)+.6*Math.sin(5*lon-2*lat)-.4
    const wet = global || ground<0
    s.wet[i] = wet ? 1 : 0
    s.depth[i] = global ? 8000 : column ? column(x,y) : wet ? 4000*-ground : 0
    s.u[i] = wet ? speed*(Math.cos(3*lat)+.4*Math.sin(5*lon+2*lat)) : 0
    s.v[i] = wet ? speed*.6*Math.sin(4*lon-lat)*Math.cos(lat) : 0
  }
  return s
}
function disc(g:ForceGrid, s:State, lon0:number, lat0:number, r:number, peak:number) {
  for (let y=0;y<g.H;y++) for (let x=0;x<g.W;x++) {
    const lat=latOf(g,y)*DEG, lon=lonOf(g,x)*DEG
    const d = Math.acos(Math.min(1, Math.sin(lat)*Math.sin(lat0*DEG)+Math.cos(lat)*Math.cos(lat0*DEG)*Math.cos(lon-lon0*DEG)))/DEG
    if (d<r) s.heat[y*g.W+x] += peak*(1-d/r*.7)
  }
}
function fill(g:ForceGrid, s:State, f:(lat:number,lon:number)=>number) {
  for (let y=0;y<g.H;y++) for (let x=0;x<g.W;x++) s.heat[y*g.W+x]=f(latOf(g,y),lonOf(g,x))
}
const copy = (s:State):State => ({heat:s.heat.slice(), scratch:s.scratch.slice(), wet:s.wet.slice(), depth:s.depth.slice(),
  u:s.u.slice(), v:s.v.slice(), fresh:s.fresh?.slice()})

/** Cells whose bits differ. NaN equals NaN: JSC itself changes the sign of a NaN that the reference writes. */
function differ(a:Float32Array, b:Float32Array) {
  const x=new Uint32Array(a.buffer,a.byteOffset,a.length), y=new Uint32Array(b.buffer,b.byteOffset,b.length)
  let n=0
  for (let i=0;i<x.length;i++) if (x[i]!==y[i] && !(a[i]!==a[i] && b[i]!==b[i])) n++
  return n
}
const samePeak = (a:number, b:number) => Object.is(a,b) || (a!==a && b!==b)

interface Case {name:string; material:PlanetMaterial; seconds:number; size?:[number,number]; frames?:number; make(g:ForceGrid):State}
const SEC = 10000/30
const cases:Case[] = [
  {name:'a sparse ocean source', material:'ocean', seconds:SEC, make:g=>{const s=world(g,2,false); disc(g,s,120,-5,8,.9); return s}},
  {name:'a sparse gas source', material:'gas', seconds:SEC, make:g=>{const s=world(g,60,true); disc(g,s,120,-5,8,.9); return s}},
  {name:'a heated hemisphere', material:'gas', seconds:SEC, make:g=>{const s=world(g,60,true); fill(g,s,(lat,lon)=>lat>0 ? .3+.2*Math.sin(3*lon*DEG) : 0); return s}},
  {name:'a heated sphere of gas', material:'gas', seconds:SEC, make:g=>{const s=world(g,60,true); fill(g,s,(lat,lon)=>.4+.3*Math.sin(2*lon*DEG+lat*DEG)); return s}},
  {name:'a heated star', material:'star', seconds:SEC, make:g=>{const s=world(g,2e4,true); fill(g,s,(lat,lon)=>.5+.4*Math.cos(lon*DEG+3*lat*DEG)); return s}},
  {name:'a heated ocean', material:'ocean', seconds:SEC, make:g=>{const s=world(g,2,false); fill(g,s,(lat,lon)=>.2+.1*Math.sin(5*lon*DEG)); return s}},
  ...(['gas','ocean','magma'] as const).map(material => ({name:`${material} anomalies meeting across a pole and the date line`, material, seconds:SEC,
    make:(g:ForceGrid)=>{
      const s=world(g,1,true)
      s.depth.fill(material==='magma' ? 6 : 3000)
      const k = material==='gas' ? 1 : .05
      for (let i=0;i<g.N;i++) {const lon=lonOf(g,i%g.W); s.u[i]=(lon>0 ? 40 : -40)*k; s.v[i]=(Math.abs(lon)>170 ? 25 : -5)*k}
      disc(g,s,179.5,86,10,.8); disc(g,s,-179.5,85,10,-.6); disc(g,s,0,-88,8,.7)
      return s}})),
  {name:'shallow magma', material:'magma', seconds:SEC, make:g=>{
    const s=world(g,1.5,false,(x,y)=>[.01,.4,3,9,20][(7*x+3*y)%5]); disc(g,s,20,10,12,.95); return s}},
  {name:'neighbouring films and deep water', material:'ocean', seconds:SEC, make:g=>{
    const s=world(g,2.5,false,(x,y)=>(x+y)%2 ? .05 : 4000); disc(g,s,-150,-20,12,.7); return s}},
  {name:'signed anomalies', material:'ocean', seconds:SEC, make:g=>{const s=world(g,2,false); disc(g,s,60,5,10,.8); disc(g,s,70,5,10,-.9); return s}},
  {name:'gas at the 16 substep cap', material:'gas', seconds:SEC, make:g=>{const s=world(g,9e4,true); disc(g,s,10,60,12,.9); disc(g,s,-100,-70,12,-.5); return s}},
  {name:'ocean at the 16 substep cap', material:'ocean', seconds:SEC, make:g=>{const s=world(g,300,false); disc(g,s,-150,-20,10,.9); return s}},
  // a small source that 16 substeps spread past half the rows, so the sweep takes over within one call
  {name:'a source spreading past the dense threshold', material:'gas', seconds:SEC, size:[48,24], make:g=>{
    const s=world(g,9e4,true); s.heat[12*g.W+5]=.9; return s}},
  {name:'an empty plane', material:'gas', seconds:SEC, make:g=>world(g,40,true)},
  {name:'still water', material:'ocean', seconds:SEC, make:g=>{const s=world(g,0,false); disc(g,s,120,-5,8,.9); return s}},
  {name:'heat on dry land only', material:'ocean', seconds:SEC, make:g=>{const s=world(g,2,false); for (let i=0;i<g.N;i+=7) if (!s.wet[i]) s.heat[i]=.9; return s}},
  {name:'NaN, infinite, huge and tiny heat', material:'ocean', seconds:SEC, make:g=>{
    const s=world(g,2,false); disc(g,s,-150,-20,10,.6)
    const wet=[...s.wet.keys()].filter(i=>s.wet[i]), dry=[...s.wet.keys()].filter(i=>!s.wet[i])
    const odd=[bitsTo(0x7fc00001),bitsTo(0x7f800001),bitsTo(0xffc00000),Infinity,-Infinity,3e38,-3e38,1e-45,-0]
    odd.forEach((x,k)=>{s.heat[wet[100+37*k]]=x; s.heat[dry[50+41*k]]=x})
    return s}},
  {name:'NaN and infinite wind', material:'gas', seconds:SEC, make:g=>{const s=world(g,30,true); disc(g,s,0,0,10,.5); s.u[g.N>>1]=NaN; s.v[g.N>>2]=Infinity; return s}},
  {name:'a NaN current beside a fast one', material:'ocean', seconds:SEC, make:g=>{
    const s=world(g,2,false); disc(g,s,-150,-20,10,.6)
    const i=[...s.wet.keys()].find(i=>s.wet[i])!; s.u[i]=NaN; s.v[i]=500; return s}},
  {name:'deposits on a lava world', material:'magma', seconds:SEC, make:g=>{
    const s=world(g,1,false); disc(g,s,20,10,8,.5); s.fresh=new Float32Array(g.N)
    for (let i=0;i<g.N;i+=13) s.fresh[i]=(i%7)*.002
    s.fresh[13*17]=NaN; s.fresh[13*19]=-.1; return s}},
  {name:'a deposit shorter than the plane', material:'magma', seconds:SEC, make:g=>{
    const s=world(g,1,false); disc(g,s,20,10,8,.5); s.fresh=new Float32Array(g.N>>1).fill(.001); return s}},
  ...[Infinity,NaN,0,-5,1e300,1e-9].map(seconds => ({name:`a step of ${seconds} s`, material:'gas' as const, seconds, frames:2,
    make:(g:ForceGrid)=>{const s=world(g,30,true); disc(g,s,30,30,10,.5); return s}})),
  {name:'rock without a liquid', material:'rock', seconds:SEC, make:g=>{const s=world(g,5,false); disc(g,s,0,0,10,.9); return s}},
]

function compare(c:Case, size:[number,number]) {
  const g=createForceGrid(size[0],size[1],RADIUS[c.material]), m=materialModel(c.material)
  const ref=reference(g,m), next=createThermalLayer(g,m)
  const start=c.make(g), a=copy(start), b=copy(start)
  const frames=c.frames ?? 8
  let bad=0, saved:State|undefined
  const later:Float32Array[]=[]
  for (let f=0;f<frames;f++) {
    if (f===frames>>1) saved=copy(b)
    ref.advect(c.seconds,a.heat,a.scratch,a.wet,a.depth,a.u,a.v)
    next.advect(c.seconds,b.heat,b.scratch,b.wet,b.depth,b.u,b.v)
    bad+=differ(a.heat,b.heat)
    const pa=ref.exchange(c.seconds,a.heat,a.wet,a.depth,a.fresh), pb=next.exchange(c.seconds,b.heat,b.wet,b.depth,b.fresh)
    if (!samePeak(pa,pb)) bad++
    bad+=differ(a.heat,b.heat)
    if (f>=frames>>1) later.push(b.heat.slice())
  }
  // inputs other than heat are read only
  bad+=differ(a.depth,b.depth)+differ(a.u,b.u)+differ(a.v,b.v)+differ(start.depth,b.depth)
  if (a.wet.some((w,i)=>w!==b.wet[i])) bad++
  // replay the second half from the saved state with new planes: the layer forgets the old ones
  const r=saved!, fresh2={...r, heat:r.heat.slice(), scratch:new Float32Array(g.N).fill(-7)}
  for (let f=frames>>1, k=0; f<frames; f++, k++) {
    next.advect(c.seconds,fresh2.heat,fresh2.scratch,fresh2.wet,fresh2.depth,fresh2.u,fresh2.v)
    next.exchange(c.seconds,fresh2.heat,fresh2.wet,fresh2.depth,fresh2.fresh)
    bad+=differ(fresh2.heat,later[k])
  }
  return bad
}

for (const c of cases) test(`${c.name} moves and cools heat bit for bit as the full sweep`, () => {
  for (const size of c.size ? [c.size] : [[64,32],[90,45],[256,128]] as [number,number][]) expect([size.join('x'), compare(c,size)]).toEqual([size.join('x'), 0])
})

test('the cases move heat: a local source spreads, the cap binds and the plane stays finite', () => {
  const g=createForceGrid(256,128,RADIUS.ocean), m=materialModel('ocean'), layer=createThermalLayer(g,m)
  const s=world(g,1500,false)
  disc(g,s,-150,-20,10,.9)
  const before=s.heat.slice()
  layer.advect(SEC,s.heat,s.scratch,s.wet,s.depth,s.u,s.v)
  let moved=0
  for (let i=0;i<g.N;i++) if (before[i]===0 && s.heat[i]!==0) moved++
  expect(moved).toBeGreaterThan(20)
  expect(s.heat.every(Number.isFinite)).toBe(true)
  // the cap binds at this speed
  let vmax=0
  for (let i=0;i<g.N;i++) if (s.wet[i]) vmax=Math.max(vmax,Math.abs(s.u[i]),Math.abs(s.v[i]))
  expect(Math.ceil(2*SEC*vmax*(1/g.minDx+1/g.northM))).toBeGreaterThan(16)
})

test('a complete planet steps identically with the layer used twice in a row', async () => {
  const {createPlanetForces}=await import('../../src/simulation/planetForces')
  const make=() => {
    const f=createPlanetForces({width:128, height:64, material:'ocean'})
    f.apply({kind:'heat', lon:179, lat:-60, radiusDeg:6, strength:2})
    f.apply({kind:'tsunami', lon:-179, lat:-58, radiusDeg:8, strength:2, bearingDeg:10})
    f.apply({kind:'volcano', lon:20, lat:5, radiusDeg:3, strength:1})
    return f
  }
  const a=make(), b=make()
  for (let i=0;i<8;i++) {a.step(1/30); b.step(1/30)}
  const back=b.checkpoint()
  const trail:Float32Array[]=[]
  for (let i=0;i<8;i++) {a.step(1/30); b.step(1/30); expect(differ(a.heat,b.heat)).toBe(0); trail.push(b.heat.slice())}
  back()
  for (let i=0;i<8;i++) {b.step(1/30); expect(differ(b.heat,trail[i])).toBe(0)}
  expect(trail.at(-1)!.some(x=>x!==0)).toBe(true)
})
