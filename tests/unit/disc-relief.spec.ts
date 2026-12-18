import {expect,test} from 'bun:test'
import {createDiscRelief,type PlanetDisc} from '../../src/gpu/planetDiscs'
import {rasterPlanetDisc} from '../../src/gpu/discs/canvas'
import {checkDiscRelief} from '../../src/gpu/discs/relief'

const width=16,height=8,radiusM=800/Math.PI // spacing 100 m along a meridian
const grid=(h:(x:number,y:number)=>number)=>({
  width,height,radiusM,samples:Int16Array.from({length:width*height},(_,i)=>h(i%width,Math.floor(i/width))),
})
const slope=(map:ReturnType<typeof createDiscRelief>,x:number,y:number)=>{
  const i=(y*map.width+x)*2
  return [(map.slopes[i]-128)/254,(map.slopes[i+1]-128)/254]
}
test('disc relief uses metric cell centres, signed slopes and explicit radius without changing samples',()=>{
  const input=grid((x,y)=>x*12+y*7),copy=input.samples.slice()
  const map=createDiscRelief(input)
  expect(input.samples).toEqual(copy)
  expect(map.slopes.byteLength).toBe(width*height*2)
  for(let y=0;y<height;y++){
    const [e,n]=slope(map,3,y)
    expect(Math.abs(e-Math.min(.5,.12/Math.sin(Math.PI*(y+.5)/height)))).toBeLessThan(.5/254)
    expect(Math.abs(n+.07)).toBeLessThan(.5/254)
  }
  expect(createDiscRelief({...input,radiusM:radiusM*2})).toEqual(createDiscRelief({...input,exaggeration:.5}))
})
test('disc relief wraps the date line, uses a valid one-sided slope and leaves missing centres flat',()=>{
  const input=grid((x,y)=>x===1&&y===4?-32768:x===15?-20:x*2)
  const map=createDiscRelief(input)
  expect(slope(map,0,4)[0]).toBeCloseTo(.2/Math.cos(Math.PI/16),2)
  expect(slope(map,0,3)[0]).toBeCloseTo(.11/Math.cos(Math.PI/16),2)
  expect(slope(map,15,3)[0]).toBeCloseTo(-.14/Math.cos(Math.PI/16),2)
  expect(slope(map,1,4)).toEqual([0,0])
  const samples=Float32Array.from(input.samples,v=>v===-32768?NaN:v)
  expect(createDiscRelief({...input,samples})).toEqual(map)
})
test('water plane clips underwater slopes and coastal differences without treating lunar basins as sea',()=>{
  const input=grid(x=>x<5?-3000:x===5?-32768:x*10-50)
  const wet=createDiscRelief({...input,waterLevelM:0})
  expect(slope(wet,4,2)).toEqual([0,0])
  expect(slope(wet,6,3)[0]).toBeCloseTo(.1,2)
  input.samples[3*width+5]=-1000
  expect(slope(createDiscRelief(input),5,3)[0]).toBe(.5)
  expect(slope(createDiscRelief({...input,waterLevelM:0}),6,3)[0]).toBeCloseTo(.1,2)
  expect(slope(createDiscRelief({...input,waterLevelM:0}),5,3)).toEqual([0,0])
})
test('malformed maps and invalid physical settings are rejected',()=>{
  const input=grid(()=>0)
  for(const bad of [{samples:[1,2]},{width:4},{height:1},{radiusM:0},{radiusM:Infinity},{exaggeration:-1},{waterLevelM:NaN}])
    expect(()=>createDiscRelief({...input,...bad})).toThrow(RangeError)
  expect(()=>checkDiscRelief({width,height,slopes:new Uint8Array(3)})).toThrow(RangeError)
})
test('software relighting of a slope follows the sun in both axes and at the antimeridian',()=>{
  const disc:PlanetDisc={x:.5,y:.5,radius:150,seed:11,angle:0,biome:'metal',atmosphere:0,
    color:'#999999',accent:'#777777',shadow:'#333333',natural:true}
  const out=new Uint8ClampedArray(4)
  const value=(axis:number,sign:number)=>{
    disc.light=axis?[0,sign,.51]:[sign,0,.51]
    rasterPlanetDisc(disc,{left:0,top:0,width:1,height:1,step:1},out)
    return out[0]
  }
  for(const angle of [0,Math.PI,-Math.PI])for(const axis of [0,1]){
    disc.angle=angle
    disc.relief=createDiscRelief(grid((x,y)=>axis?-30*y:30*((x+(angle?8:0))%16)))
    expect(value(axis,-1)).toBeGreaterThan(value(axis,1)+10)
  }
})
