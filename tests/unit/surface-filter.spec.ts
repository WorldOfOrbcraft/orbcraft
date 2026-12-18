import {floodCover} from '../../src/gpu/waterPlane'
import {expect,test} from 'bun:test'
import {sampleCubicGrid} from '../../src/gpu/cubicGrid'
import {fieldLight, fieldOf, fieldSurface, sampleField} from '../../src/gpu/discs/forceCanvas'
import {thermalRadiance} from '../../src/gpu/physicalSurface'
import {FORCE_SURFACE,packWaterPlane} from '../../src/gpu/waterResponse'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createAdvectedForces} from '../../src/simulation/surfaceTransport'

// Cardinal B-spline centred on a source sample. Use distances rather than the four polynomials in the filter.
function basis(distance:number) {
  const a=Math.abs(distance)
  return a<1 ? 2/3-a*a+a*a*a/2 : a<2 ? (2-a)**3/6 : 0
}
test('cubic samples at and between cells wrap longitude, clamp poles, and never overshoot',()=>{
  for(const [w,h,stride] of [[1,1,1],[2,3,2],[9,4,4],[17,11,3]]) {
    const grid=Float32Array.from({length:w*h*stride},(_,i)=>Math.sin(i*.72)*.25+i%stride)
    const saved=grid.slice(), out=new Float64Array(stride+1)
    out[stride]=42
    for(const u of [-1.125,-.001,0,.5/w,.33,.9999,1,1.5,2.99])for(const v of [-.5,0,.5/h,.18,.83,1,1.23]){
      sampleCubicGrid(grid,w,h,stride,u,v,out)
      const x=u*w-.5,y=v*h-.5
      for(let ch=0;ch<stride;ch++){
        let sum=0
        for(let j=Math.floor(y)-1;j<=Math.floor(y)+2;j++)for(let i=Math.floor(x)-1;i<=Math.floor(x)+2;i++){
          const index=Math.min(h-1,Math.max(0,j))*w+((i%w)+w)%w
          sum+=grid[index*stride+ch]*basis(j-y)*basis(i-x)
        }
        expect(out[ch]).toBeCloseTo(sum,12)
        expect(Math.abs(out[ch]-ch)).toBeLessThanOrEqual(.25000000001)
      }
      expect(out[stride]).toBe(42)
    }
    expect(grid).toEqual(saved)
  }
})

const width=64,height=32, N=width*height
function sampleOcean(depth:number, crest:number, gradient:number, wind=0, jumpMps?:number) {
  const f=createPlanetForces({width,height,elevation:new Float32Array(N).fill(-depth)})
  const distance=2*Math.PI*f.radiusM/width
  // An east-rising patch of constant free-surface slope around the equator, sampled at the central meridian.
  for(let i=0;i<N;i++) {
    const run=(i%width+.5-width/2)*distance*Math.cos(((i/width|0)+.5-height/2)*Math.PI/height)
    const delta=crest+Math.max(-3,Math.min(3,run*gradient))
    f.wave[i]=delta;f.water[i]=depth+delta;f.windEast[i]=wind
  }
  const forces=jumpMps===undefined ? f : {...f,waterJumpMps:new Float32Array(N).fill(jumpMps)}
  const state=fieldOf({field:{mode:'ocean',forces,seconds:0}})!
  sampleField(state,0,0)
  fieldSurface(state,0,0,0,0,1,1,.02,.03,.08,.9,.2)
  return state
}
test('deep water changes diffuse slope, reflects at the physical angle and never paints a white annulus',()=>{
  for(const slope of [-1e-6,1e-6]){
    const {wave,response,plane}=sampleOcean(4000,10,slope)
    expect(plane[0]).toBe(0)
    expect(Array.from(response.subarray(0,3))).toEqual([.02,.03,.08])
    expect(response[6]).toBe(.9)
    expect(Math.abs(response[3])).toBeGreaterThan(.02)
    expect(response[3]).toBe(wave[0])
    expect(wave[0]*wave[3]).toBeCloseTo(slope,11)
  }
})
test('a compressive front breaks in shallow water, while a raised surface at rest and wind alone stay clear',()=>{
  // Same 2 m crest over a 2 m bed. Only the advancing front has a velocity jump.
  const jump=2*(Math.sqrt(9.81*4)-Math.sqrt(9.81*2))
  const broken=sampleOcean(2,2,0,0,jump), calm=sampleOcean(4000,0,0,15)
  for(const clear of [sampleOcean(2,2,0),sampleOcean(4000,2,0,0,jump)]) {
    expect(clear.plane[0]).toBe(0)
    expect(clear.response[0]).toBe(.02)
    expect(clear.response[6]).toBe(.9)
  }
  expect(broken.plane[0]).toBeCloseTo(1,12)
  expect(broken.response[0]).toBeCloseTo(FORCE_SURFACE.foam[0],12)
  expect(broken.response[6]).toBeCloseTo(0,12)
  expect(calm.response[7]**4).toBeCloseTo(.2**4+30*FORCE_SURFACE.coxMunk,10)
  expect(calm.response[3]).toBe(0)
  expect(calm.response[0]).toBe(.02)
})

test('self-emission is the excess over the undisturbed material, attenuated on the way to the eye',()=>{
  for(const material of ['rock','ice','magma'] as const){
    const f=createPlanetForces({width,height,material})
    f.heat.fill(material==='magma'?0:1)
    if(material==='magma')f.heightDelta.fill(-1500)
    const state=fieldOf({field:{mode:material,forces:f,seconds:0}})!
    sampleField(state,0,0)
    const {surface,scale}=state.thermal,hot=thermalRadiance(surface+scale),cold=thermalRadiance(surface)
    for(const transmission of [0,.25,1]){
      const light=new Float64Array(3)
      fieldLight(state,transmission,light)
      for(let k=0;k<3;k++)expect(light[k]).toBeCloseTo(material==='ice'?0:transmission*(hot[k]-cold[k]),10)
      if(material!=='ice'&&transmission>0)expect(light[0]).toBeGreaterThan(light[2])
    }
  }
})

test('gas texture follows advected coordinates, stays fixed on hold, and forgets the flow on reset',()=>{
  const forces=createAdvectedForces({width,height,material:'gas'})
  const disc={field:{mode:'gas' as const,forces,seconds:0}}
  expect(fieldOf(disc)).toBeUndefined()
  forces.apply({kind:'storm',lon:0,lat:25,radiusDeg:18,strength:1})
  forces.step(.04)
  const state=fieldOf(disc)!
  expect(sampleField(state,.12,.4)).toBe(true)
  const uv=state.origin.slice()
  expect(Math.hypot(uv[0]-.12,uv[1]-.4)).toBeGreaterThan(.00001)
  sampleField(state,.12,.4)
  expect(state.origin).toEqual(uv)
  forces.reset()
  expect(fieldOf(disc)).toBeUndefined()
})

test('one water pass emits either supported RG layout with identical slopes and no second resample',()=>{
  const width=13,height=7, wave=new Float32Array(width*height),water=wave.slice()
  for(let i=0;i<wave.length;i++) {
    wave[i]=i%19===0?NaN:i%17===0?-Infinity:i%9-3
    water[i]=i%6===0?0:i%7+1
  }
  const before=[wave.slice(),water.slice()]
  const forces={width,height,radiusM:6371000,wave,water}
  const cols=Int32Array.of(12,0,2,6,7,10,11),rows=Int32Array.of(6,3,1,0)
  const a=new Float32Array(cols.length*rows.length*4).fill(-1),b=a.slice()
  const peak=packWaterPlane(a,cols,rows,forces)
  expect(peak).toBeGreaterThan(0)
  expect(packWaterPlane(b,cols,rows,forces,'wave')).toBe(peak)
  let k=0
  for(const y of rows)for(const x of cols){
    const i=y*width+x
    expect(b[k]).toBe(Number.isFinite(wave[i])?wave[i]:0)
    expect(b[k+1]).toBe(a[k])
    expect(a[k+1]).toBe(water[i]>0&&Number.isFinite(wave[i])?1:0)
    expect(b[k+2]).toBe(a[k+2])
    expect(b[k+3]).toBe(a[k+3])
    k+=4
  }
  expect(new Uint8Array(wave.buffer)).toEqual(new Uint8Array(before[0].buffer))
  expect(new Uint8Array(water.buffer)).toEqual(new Uint8Array(before[1].buffer))
})

test('a level lake spreading over stepped land has no artificial slope or standing whitecaps',()=>{
  const width=8, height=4, N=width*height, water=new Float32Array(N), wave=water.slice()
  const groundElevationM=Float32Array.from({length:N},(_,i)=>[-30,0,1,2,3,4,4.99,5][i%width])
  for(let i=0;i<N;i++) {
    const d=water[i]=Math.fround(5-groundElevationM[i])
    wave[i]=d>.01?5-Math.max(0,groundElevationM[i]):0
  }
  const field={width,height,radiusM:6371000,groundElevationM,water,wave}
  const x=Int32Array.from({length:width},(_,i)=>i), y=Int32Array.of(0,1,2,3)
  const out=new Float32Array(4*N)
  expect(packWaterPlane(out,x,y,field,'level')).toBe(0)
  for(let i=0;i<N;i++) {
    expect(out[4*i]).toBe(water[i]>.01?5:0)
    expect(out[4*i+1]).toBe(0)
    expect(out[4*i+2]).toBe(0)
    expect(out[4*i+3]).toBe(0)
  }
  packWaterPlane(out,x,y,field)
  for(let i=0;i<N;i++) expect(out[4*i+1]).toBe(Number(water[i]>.01))
  // The bank still has a level surface, but only its lower terrain is submerged.
  expect(floodCover(5-4)).toBe(1)
  expect(floodCover(5-4.75)).toBe(.5)
  expect(floodCover(5-5)).toBe(0)
  expect(floodCover(5-15)).toBe(0)
})
