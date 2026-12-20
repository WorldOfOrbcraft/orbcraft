import {expect,test} from 'bun:test'
import {renderClimateGlobe,renderClimateGlobeDetailed} from '../../src/simulation/climateGlobe'
import type {ClimateGlobeOptions} from '../../src/simulation/climateGlobe'
import type {ClimateColumn,ClimateState,ClimateWorld,PlanetClimate} from '../../src/simulation/planetClimate'

// Synthetic constants chosen to exercise the renderer. They are not data for any real body.
const GW=48,GH=24,N=GW*GH
const layer=(depthM:number)=>({depthM,tidalWm2:0,substances:[{id:'rock',fraction:1,density:2500,heatCapacity:900,conductivity:2,heatWkg:0,infraredM2kg:0,shortwaveM2kg:0}]})
const volatile={id:'v',meltingK:273,fusionJkg:3e5,vaporizationJkg:2.5e6,gasConstant:461,referenceK:273,referencePa:600,iceDensity:900,iceAlbedo:0.7,coverKgM2:50,vaporOpacity:0}
const planet=(over:Partial<PlanetClimate> = {}):PlanetClimate => ({
  orbit:{solarConstantWm2:1000,obliquityDeg:20,eccentricity:0.02,perihelionLongitudeDeg:100},
  radiusM:3e6,gravity:5,yearS:1e7,solarDayS:8e4,rotationS:8e4,initialLongitudeDeg:0,dailyMean:false,
  pressurePa:5e4,gases:[{id:'gas',fraction:1,density:1.2,heatCapacity:1000,conductivity:0.02,heatWkg:0,infraredM2kg:1e-4,shortwaveM2kg:1e-6}],
  hazeDepth:0,cloudAlbedo:0.7,cloudOpacity:2,sensibleWm2K:5,evaporationS:1e6,precipitationS:1e6,airMixM2s:1e6,oceanMixM2s:1e3,
  windMs:10,currentMs:0.1,iceFlowM2s:0,maxStepS:3600,...over
})
interface Spec {elevation?:(lat:number,lon:number)=>number;ocean?:(lat:number,lon:number)=>boolean;temp?:(lat:number,lon:number)=>number;ice?:(lat:number,lon:number)=>number}
function makeWorld(p:PlanetClimate,spec:Spec = {}):{world:ClimateWorld;state:ClimateState} {
  const columns:ClimateColumn[] = [],cells:ClimateState['columns'] = []
  for(let i=0;i<N;i++){
    const lat=Math.asin(1-2*(Math.floor(i/GW)+.5)/GH)*180/Math.PI,lon=360*(i%GW+.5)/GW-180
    const ocean=spec.ocean?.(lat,lon)??false
    columns.push({elevationM:spec.elevation?.(lat,lon)??(ocean?-3000:500),albedo:0.3,emissivity:0.95,layers:[layer(50)],ocean,volatile:{...volatile},basalWm2:0,weatherability:0})
    cells.push({temperatureK:[spec.temp?.(lat,lon)??280],airK:270,liquid:ocean?1000:0,ice:spec.ice?.(lat,lon)??0,vapor:0})
  }
  return {world:{width:GW,height:GH,planet:p,columns},state:{timeS:0,columns:cells}}
}
const SIZE=96
const base:ClimateGlobeOptions = {width:SIZE,height:SIZE,sunLongitudeDeg:0,sunLatitudeDeg:0}
const px=(img:Uint8ClampedArray,x:number,y:number,w = SIZE) => {const o=(Math.round(y)*w+Math.round(x))*4;return [img[o],img[o+1],img[o+2],img[o+3]]}
const luma=(img:Uint8ClampedArray,x:number,y:number,w = SIZE) => {const c=px(img,x,y,w);return .2126*c[0]+.7152*c[1]+.0722*c[2]}
const diff=(a:Uint8ClampedArray,b:Uint8ClampedArray) => {let d=0;for(let i=0;i<a.length;i++)d+=Math.abs(a[i]-b[i]);return d}

test('returns straight-alpha RGBA, is deterministic and leaves its inputs unchanged',() => {
  const {world,state}=makeWorld(planet(),{ocean:(la,lo) => lo>0&&la<20})
  const before=JSON.stringify({world,state})
  const a=renderClimateGlobe(world,state,base),b=renderClimateGlobe(world,state,base)
  expect(a).toBeInstanceOf(Uint8ClampedArray)
  expect(a.length).toBe(SIZE*SIZE*4)
  expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
  expect(JSON.stringify({world,state})).toBe(before)
})

test('the globe is a disc: opaque centre, empty corner, background composited without a halo for airless bodies',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}))
  const img=renderClimateGlobe(world,state,base)
  expect(px(img,SIZE/2,SIZE/2)[3]).toBe(255)
  expect(px(img,1,1)[3]).toBe(0)
  expect(px(img,SIZE/2,2)[3]).toBe(0) // above the disc (radius 0.9 of half size)
  const withBg=renderClimateGlobe(world,state,{...base,background:[10,20,30,1]})
  expect(px(withBg,1,1)).toEqual([10,20,30,255])
})

test('east-positive longitude: a sun at +90 lights the right half and a sun at -90 the left half',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}))
  const east=renderClimateGlobe(world,state,{...base,sunLongitudeDeg:90})
  const west=renderClimateGlobe(world,state,{...base,sunLongitudeDeg:-90})
  const y=SIZE/2
  expect(luma(east,SIZE*0.7,y)).toBeGreaterThan(luma(east,SIZE*0.3,y)*3)
  expect(luma(west,SIZE*0.3,y)).toBeGreaterThan(luma(west,SIZE*0.7,y)*3)
})

test('north-positive latitude and roll: a northern sun lights the top, and 90 degrees of roll moves it to the left',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}))
  const north=renderClimateGlobe(world,state,{...base,sunLatitudeDeg:80})
  expect(luma(north,SIZE/2,SIZE*0.3)).toBeGreaterThan(luma(north,SIZE/2,SIZE*0.7)*3)
  const rolled=renderClimateGlobe(world,state,{...base,sunLatitudeDeg:80,rollDeg:90})
  expect(luma(rolled,SIZE*0.3,SIZE/2)).toBeGreaterThan(luma(rolled,SIZE*0.7,SIZE/2)*3)
})

test('the view centre follows longitude and latitude, and the night side is darker than the day side',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}),{ocean:(_,lo) => lo>20&&lo<100})
  const away=renderClimateGlobe(world,state,{...base,longitudeDeg:180})
  const day=renderClimateGlobe(world,state,{...base,longitudeDeg:0})
  expect(luma(day,SIZE/2,SIZE/2)).toBeGreaterThan(luma(away,SIZE/2,SIZE/2)*5)
  // Ocean lies between 20 and 100 degrees east, so it shows on the right when centred at 0 and not on the left.
  const lit=renderClimateGlobe(world,state,{...base,sunLongitudeDeg:60})
  const o=px(lit,Math.round(SIZE/2+SIZE*0.35),SIZE/2),l=px(lit,Math.round(SIZE/2-SIZE*0.35),SIZE/2)
  expect(o[2]).toBeGreaterThan(o[0]) // blue water on the right
  expect(l[0]).toBeGreaterThanOrEqual(l[2]) // land on the left
})

test('relief shading flips with the sun direction and leaves flat ground unshaded',() => {
  const peak=(lat:number,lon:number) => 6000*Math.exp(-((lon/18)**2+(lat/18)**2))
  const hills=makeWorld(planet({pressurePa:0,gases:[]}),{elevation:peak})
  const flat=makeWorld(planet({pressurePa:0,gases:[]}))
  const o:ClimateGlobeOptions = {...base,reliefExaggeration:40}
  const fromEast=renderClimateGlobe(hills.world,hills.state,{...o,sunLongitudeDeg:50})
  const fromWest=renderClimateGlobe(hills.world,hills.state,{...o,sunLongitudeDeg:-50})
  const a=Math.round(SIZE*0.42),b=Math.round(SIZE*0.58),y=SIZE/2
  expect(luma(fromEast,b,y)).toBeGreaterThan(luma(fromEast,a,y))
  expect(luma(fromWest,a,y)).toBeGreaterThan(luma(fromWest,b,y))
  const f=renderClimateGlobe(flat.world,flat.state,{...o,sunLongitudeDeg:50})
  expect(Math.abs(luma(f,a,y)-luma(f,b,y))).toBeLessThan(luma(f,b,y)*0.35)
  // The elevations were only read.
  expect(hills.world.columns[0].elevationM).toBe(peak(Math.asin(1-1/GH)*180/Math.PI,360*.5/GW-180))
})

test('the limb glow comes from the planet data: none without a gas, more with a thicker one',() => {
  const thin=makeWorld(planet({pressurePa:0,gases:[]})),thick=makeWorld(planet({pressurePa:5e4})),dense=makeWorld(planet({pressurePa:5e6}))
  const r=(w:{world:ClimateWorld;state:ClimateState}) => renderClimateGlobeDetailed(w.world,w.state,{...base,sunLongitudeDeg:90})
  const outside=(img:Uint8ClampedArray) => px(img,SIZE/2+Math.round(SIZE*0.45)+1,SIZE/2)[3]
  const a=r(thin),b=r(thick),c=r(dense)
  expect(a.info.atmosphere).toBeNull()
  expect(outside(a.rgba)).toBe(0)
  expect(outside(b.rgba)).toBeGreaterThan(10)
  expect(c.info.atmosphere!.opticalDepth).toBeGreaterThan(b.info.atmosphere!.opticalDepth*10)
  expect(outside(c.rgba)).toBeGreaterThanOrEqual(outside(b.rgba))
  // Beyond the glow the image is empty again.
  expect(px(b.rgba,SIZE/2,0)[3]).toBe(0)
})

test('the glow is on the sunward limb only',() => {
  const {world,state}=makeWorld(planet())
  const img=renderClimateGlobe(world,state,{...base,sunLongitudeDeg:90})
  const d=Math.round(SIZE*0.45)+1
  expect(px(img,SIZE/2+d,SIZE/2)[3]).toBeGreaterThan(px(img,SIZE/2-d-1,SIZE/2)[3]*3)
})

test('clouds brighten the day side, follow the supplied field and reject a wrong length',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}))
  const clear=renderClimateGlobe(world,state,{...base,clouds:true,cloud:new Float64Array(N)})
  const overcast=renderClimateGlobe(world,state,{...base,clouds:true,cloud:new Float64Array(N).fill(1)})
  expect(luma(overcast,SIZE/2,SIZE/2)).toBeGreaterThan(luma(clear,SIZE/2,SIZE/2)*1.5)
  const patch=new Float64Array(N);for(let i=0;i<N;i++)patch[i]=(i%GW)>=GW/2?1:0 // eastern hemisphere
  const half=renderClimateGlobe(world,state,{...base,clouds:true,cloud:patch})
  expect(luma(half,Math.round(SIZE*0.65),SIZE/2)).toBeGreaterThan(luma(half,Math.round(SIZE*0.35),SIZE/2)*1.3)
  expect(() => renderClimateGlobe(world,state,{...base,clouds:true,cloud:new Float64Array(3)})).toThrow(RangeError)
  // Without a gas the cloud field is ignored unless asked for.
  expect(diff(renderClimateGlobe(world,state,{...base,cloud:new Float64Array(N).fill(1)}),clear)).toBe(0)
})

test('sea ice and hot ground change the surface colour',() => {
  const flat={pressurePa:0,gases:[]}
  const plain=makeWorld(planet(flat),{ocean:() => true})
  const iced=makeWorld(planet(flat),{ocean:() => true,ice:() => 200})
  const dull:ClimateGlobeOptions = {...base,glint:false}
  const a=renderClimateGlobe(plain.world,plain.state,dull),b=renderClimateGlobe(iced.world,iced.state,dull)
  expect(luma(b,SIZE/2,SIZE/2)).toBeGreaterThan(luma(a,SIZE/2,SIZE/2)*1.5)
  const cold=makeWorld(planet(flat)),hot=makeWorld(planet(flat),{temp:() => 1600})
  const night:ClimateGlobeOptions = {...base,sunLongitudeDeg:180}
  const c=renderClimateGlobe(cold.world,cold.state,night),h=renderClimateGlobe(hot.world,hot.state,night)
  expect(px(h,SIZE/2,SIZE/2)[0]).toBeGreaterThan(px(c,SIZE/2,SIZE/2)[0]+60)
  expect(px(h,SIZE/2,SIZE/2)[0]).toBeGreaterThan(px(h,SIZE/2,SIZE/2)[2])
})

test('scalar modes colour the data through the legend scale and report a legend',() => {
  const {world,state}=makeWorld(planet(),{temp:(_,lo) => lo>=0?300:220})
  const r=renderClimateGlobeDetailed(world,state,{...base,mode:'temperature',sunLongitudeDeg:0,shading:0,legend:false,longitudeDeg:0,latitudeDeg:0})
  const lg=r.info.legend!
  expect(lg.min).toBe(220);expect(lg.max).toBe(300);expect(lg.unit).toBe('K')
  expect(lg.ticks.length).toBeGreaterThanOrEqual(2)
  const top=[lg.lut[255*3],lg.lut[255*3+1],lg.lut[255*3+2]]
  const c=px(r.rgba,Math.round(SIZE*0.7),SIZE/2),w=px(r.rgba,Math.round(SIZE*0.3),SIZE/2)
  for(let k=0;k<3;k++)expect(Math.abs(c[k]-top[k])).toBeLessThanOrEqual(2)
  expect(w[0]+w[1]+w[2]).toBeLessThan(c[0]+c[1]+c[2])
  const c2=renderClimateGlobeDetailed(world,state,{...base,mode:'temperature',temperatureUnit:'C'}).info.legend!
  expect(c2.unit).toBe('C');expect(c2.min).toBeCloseTo(220-273.15,9)
  const fixed=renderClimateGlobeDetailed(world,state,{...base,mode:'temperature',range:[100,500]}).info.legend!
  expect([fixed.min,fixed.max]).toEqual([100,500])
})

test('the legend draws a colour bar inside the image only when asked, and keeps the data pixels away from it',() => {
  const {world,state}=makeWorld(planet(),{temp:(la) => 250+la/2})
  const m:ClimateGlobeOptions = {...base,width:200,height:200,mode:'temperature'}
  const on=renderClimateGlobe(world,state,m),off=renderClimateGlobe(world,state,{...m,legend:false})
  expect(diff(on,off)).toBeGreaterThan(0)
  expect(Buffer.from(on.subarray(0,200*40*4)).equals(Buffer.from(off.subarray(0,200*40*4)))).toBe(true) // top of the image untouched
  const right=renderClimateGlobe(world,state,{...m,legend:'right'})
  expect(diff(right,off)).toBeGreaterThan(0)
  expect(diff(right,on)).toBeGreaterThan(0)
  const surfaceDefault=renderClimateGlobe(world,state,{...m,mode:'surface'})
  expect(renderClimateGlobeDetailed(world,state,{...m,mode:'surface'}).info.legend).toBeNull()
  expect(surfaceDefault.length).toBe(200*200*4)
})

test('other scalar modes use the right quantity and reject missing inputs',() => {
  const {world,state}=makeWorld(planet(),{ocean:(la) => la>0})
  const lg=(options:Partial<ClimateGlobeOptions>) => renderClimateGlobeDetailed(world,state,{...base,...options}).info.legend!
  expect(lg({mode:'airTemperature'}).min).toBe(269.5) // a constant field gets a unit-wide scale around its value
  expect(lg({mode:'elevation'}).min).toBe(-3000)
  expect(lg({mode:'albedo'}).max).toBeGreaterThan(0.29)
  expect(lg({mode:'insolation'}).max).toBeGreaterThan(0)
  const f=new Float64Array(N).map((_,i) => i);f[5]=NaN
  const field=lg({mode:'field',field:f,fieldLabel:'x',fieldUnit:'m'})
  expect([field.min,field.max]).toEqual([0,N-1])
  expect(() => renderClimateGlobe(world,state,{...base,mode:'field'})).toThrow(RangeError)
  expect(() => renderClimateGlobe(world,state,{...base,mode:'airSpeed'})).toThrow(RangeError)
  const speeds=new Float64Array(N).fill(3),zeros=new Float64Array(N)
  const sp=lg({mode:'airSpeed',airEastMs:speeds,airNorthMs:zeros})
  expect(sp.max).toBeGreaterThan(sp.min)
})

test('vectors point east and north on the screen and follow the roll',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}))
  const ones=new Float64Array(N).fill(5),zeros=new Float64Array(N)
  const size=240,o:ClimateGlobeOptions = {...base,glint:false,width:size,height:size,vectorSpacingPx:40}
  const plain=renderClimateGlobe(world,state,o)
  const bbox=(img:Uint8ClampedArray) => {
    let x0=1e9,x1=-1,y0=1e9,y1=-1
    for(let y=60;y<180;y++)for(let x=60;x<180;x++){
      const i=(y*size+x)*4
      if(Math.abs(img[i]-plain[i])+Math.abs(img[i+1]-plain[i+1])+Math.abs(img[i+2]-plain[i+2])>60){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
    }
    return {w:x1-x0,h:y1-y0}
  }
  const east=renderClimateGlobeDetailed(world,state,{...o,vectors:'air',airEastMs:ones,airNorthMs:zeros,vectorScaleMs:5})
  expect(east.info.vectorScaleMs).toEqual({air:5,ocean:null})
  const e=bbox(east.rgba)
  expect(e.w).toBeGreaterThan(e.h) // drawn in a wide band
  // A single arrow, 90 px long and centred on the globe: for an eastward flow the head, with its wings, is on the right.
  const lone:ClimateGlobeOptions = {...o,vectors:'air',vectorScaleMs:20,vectorSpacingPx:400}
  const arrow=renderClimateGlobe(world,state,{...lone,airEastMs:ones,airNorthMs:zeros})
  const spread=(img:Uint8ClampedArray,x0:number,x1:number) => {
    let m=0,c=0
    for(let y=60;y<180;y++)for(let x=x0;x<x1;x++){
      const i=(y*size+x)*4
      if(Math.abs(img[i]-plain[i])>25){m=Math.max(m,Math.abs(y-120));c++}
    }
    return {m,c}
  }
  const tail=spread(arrow,70,90),head=spread(arrow,150,168)
  expect(tail.c).toBeGreaterThan(5)
  expect(head.m).toBeGreaterThan(tail.m+2)
  const west=renderClimateGlobe(world,state,{...lone,airEastMs:ones.map(v => -v),airNorthMs:zeros})
  expect(spread(west,70,90).m).toBeGreaterThan(spread(west,150,168).m+2)
  // A northward flow points up the screen, and 90 degrees of counter-clockwise roll turns an eastward flow to point up.
  const column=(img:Uint8ClampedArray,y0:number,y1:number) => {
    let m=0
    for(let y=y0;y<y1;y++)for(let x=100;x<140;x++){const i=(y*size+x)*4;if(Math.abs(img[i]-plain[i])>25)m++}
    return m
  }
  const north=renderClimateGlobe(world,state,{...lone,airEastMs:zeros,airNorthMs:ones})
  const rolled=renderClimateGlobe(world,state,{...lone,airEastMs:ones,airNorthMs:zeros,rollDeg:90})
  expect(column(north,60,120)).toBeGreaterThan(5)
  expect(column(rolled,60,120)).toBeGreaterThan(5)
  expect(column(north,125,180)).toBeLessThan(column(north,60,120))
  expect(() => renderClimateGlobe(world,state,{...o,vectors:'air'})).toThrow(RangeError)
  expect(() => renderClimateGlobe(world,state,{...o,vectors:'air',airEastMs:ones})).toThrow(RangeError)
})

test('ocean arrows are drawn over water only',() => {
  const {world,state}=makeWorld(planet({pressurePa:0,gases:[]}),{ocean:(_,lo) => lo>0})
  const ones=new Float64Array(N).fill(1),zeros=new Float64Array(N)
  const o:ClimateGlobeOptions = {...base,glint:false,width:200,height:200,vectorSpacingPx:20,vectorScaleMs:1}
  const plain=renderClimateGlobe(world,state,o)
  const img=renderClimateGlobe(world,state,{...o,vectors:'ocean',oceanEastMs:ones,oceanNorthMs:zeros})
  let left=0,right=0
  for(let y=0;y<200;y++)for(let x=0;x<200;x++){
    const i=(y*200+x)*4
    if(Math.abs(img[i+2]-plain[i+2])>40)x<88?left++:right++
  }
  expect(right).toBeGreaterThan(20)
  expect(left).toBe(0)
})

test('the pixel projection is cached across states and reused buffers are filled in place',() => {
  const {world,state}=makeWorld(planet())
  const o:ClimateGlobeOptions = {...base,longitudeDeg:33,latitudeDeg:-12}
  const first=renderClimateGlobeDetailed(world,state,o)
  const second=renderClimateGlobeDetailed(world,{...state,timeS:1e4},o)
  expect(first.info.projectionCached).toBe(false)
  expect(second.info.projectionCached).toBe(true)
  const buffer=new Uint8ClampedArray(SIZE*SIZE*4)
  const r=renderClimateGlobeDetailed(world,state,{...o,out:buffer})
  expect(r.rgba).toBe(buffer)
  expect(Buffer.from(buffer).equals(Buffer.from(first.rgba))).toBe(true)
  expect(() => renderClimateGlobe(world,state,{...o,out:new Uint8ClampedArray(8)})).toThrow(RangeError)
})

test('time moves the sub-solar point and a locked spin pins it',() => {
  const rotating=makeWorld(planet()),locked=makeWorld(planet({solarDayS:null,initialLongitudeDeg:40}))
  const at=(w:{world:ClimateWorld;state:ClimateState},t:number) => renderClimateGlobeDetailed(w.world,{...w.state,timeS:t},{width:8,height:8}).info.subsolar
  expect(at(rotating,0).longitudeDeg).toBeCloseTo(0,9)
  expect(at(rotating,2e4).longitudeDeg).toBeCloseTo(-90,6) // a quarter of the solar day, the sun moves west across the ground
  expect(at(locked,0).longitudeDeg).toBeCloseTo(40,9)
  expect(at(locked,5e6).longitudeDeg).toBeCloseTo(40,9)
  expect(Math.abs(at(rotating,0).latitudeDeg)).toBeLessThanOrEqual(20+1e-9)
})

test('invalid sizes and malformed worlds are rejected',() => {
  const {world,state}=makeWorld(planet())
  for(const bad of [0,-3,2.5,Number.NaN])expect(() => renderClimateGlobe(world,state,{width:bad,height:10})).toThrow(RangeError)
  expect(() => renderClimateGlobe(world,{...state,columns:state.columns.slice(1)},base)).toThrow(RangeError)
  expect(() => renderClimateGlobe(world,state,{...base,latitudeDeg:95})).toThrow(RangeError)
  expect(() => renderClimateGlobe(world,state,{...base,mode:'temperature',range:[3,3]})).toThrow(RangeError)
})

test('rendering is body-agnostic: other radii, gravities and a world of liquid, pole to pole, all render',() => {
  for(const p of [planet({radiusM:2e5,gravity:0.3,pressurePa:0,gases:[]}),planet({radiusM:7e7,gravity:25,pressurePa:1e8})]){
    const {world,state}=makeWorld(p,{ocean:() => true})
    const img=renderClimateGlobe(world,state,{...base,latitudeDeg:90})
    expect(px(img,SIZE/2,SIZE/2)[3]).toBe(255)
    for(let i=0;i<img.length;i++)expect(Number.isFinite(img[i])).toBe(true)
  }
})

test('cached view geometry never leaks between states, options, grids or a dirty output buffer',() => {
  const hills=(lat:number,lon:number) => 3000*Math.sin(lon/20)*Math.cos(lat/15)
  const {world,state}=makeWorld(planet(),{elevation:hills,ocean:(la,lo) => lo>40&&la<30})
  const o:ClimateGlobeOptions = {...base,longitudeDeg:25,latitudeDeg:-10,rollDeg:15,background:[10,20,30,0.5]}
  const first=Uint8ClampedArray.from(renderClimateGlobe(world,state,o))
  const later:ClimateState = {...state,timeS:3e5,columns:state.columns.map(c => ({...c,temperatureK:[c.temperatureK[0]+40],liquid:0}))}
  const changed=renderClimateGlobe(world,later,{...o,sunLongitudeDeg:100,mode:'temperature'})
  expect(diff(changed,first)).toBeGreaterThan(0)
  expect(Buffer.from(renderClimateGlobe(world,state,o)).equals(Buffer.from(first))).toBe(true)
  // A buffer full of stale pixels is overwritten completely, including the region outside the globe.
  const dirty=new Uint8ClampedArray(SIZE*SIZE*4).fill(77)
  expect(Buffer.from(renderClimateGlobe(world,state,{...o,out:dirty})).equals(Buffer.from(first))).toBe(true)
  // The same view over a different grid size must not reuse the cell offsets of the first one.
  const other=makeWorld(planet(),{elevation:hills})
  const coarse:ClimateWorld = {...other.world,width:24,height:12,columns:other.world.columns.slice(0,24*12)}
  const coarseState:ClimateState = {...other.state,columns:other.state.columns.slice(0,24*12)}
  expect(() => renderClimateGlobe(coarse,coarseState,o)).not.toThrow()
  expect(Buffer.from(renderClimateGlobe(world,state,o)).equals(Buffer.from(first))).toBe(true)
  // Changing the atmosphere between frames at one view recomputes the per-pixel transmission.
  const thin=renderClimateGlobe(makeWorld(planet({pressurePa:5e3})).world,makeWorld(planet({pressurePa:5e3})).state,o)
  const thick=renderClimateGlobe(makeWorld(planet({pressurePa:5e6})).world,makeWorld(planet({pressurePa:5e6})).state,o)
  expect(diff(thin,thick)).toBeGreaterThan(0)
  expect(Buffer.from(renderClimateGlobe(world,state,o)).equals(Buffer.from(first))).toBe(true)
})
