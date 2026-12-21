import {packAvailable} from './packAvailable'
const hasPack = packAvailable('solar/surfaces/earth/1024.i16.gz')
import {expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {earthForceWaters} from '../../src/solar/surface'
import {createForcePublisher, createForceReader, createPlanetForces, readForceProbe, reduceForceBed, type WaterBasin} from '../../src/simulation/forces'
import {packWaterPlane} from '../../src/gpu/waterResponse'

const loadSource = () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/packs/solar/surfaces/earth/1024.i16.gz',import.meta.url)))
  return new Int16Array(bytes.buffer,bytes.byteOffset,1024*512)
}

for (const width of [256,512]) test.skipIf(!hasPack)('marine pockets, dry depressions and independent lake levels on Earth '+width, () => {
  const height=width/2, elevation=reduceForceBed(loadSource(),1024,512,1024/width)
  const waters=earthForceWaters(elevation)!
  expect(waters.oceanSeeds.length).toBe(width===256 ? 22 : 50)
  const f=createPlanetForces({width,height,elevation,...waters})
  const counts=new Map<number,number>()
  for(let i=0;i<elevation.length;i++) if(f.water[i]>0){
    const z=f.waterDatumM![i]
    counts.set(z,(counts.get(z)??0)+1)
  }
  expect(counts.get(0)).toBe(width===256?21562:86207)
  expect(counts.get(-29)).toBe(width===256?18:75)
  expect(counts.get(176)??0).toBe(width===512?25:0)
  expect(counts.get(Math.fround(183.2))??0).toBe(width===512?17:0)
  const probe=(x:number,y:number)=>readForceProbe(f,x,y)!
  for(const [x,y] of [[34,43],[37.3,23.2],[20,57],[51,39]])expect(probe(x,y).depthM).toBeGreaterThan(20)
  for(const [x,y] of [[27.1,29.2],[137.5,-28.5],[89.3,42.7],[-116.8,36.3],[48,47]])expect(probe(x,y).depthM).toBe(0)
  for(const [x,y] of [[-87,47.6],[-86.8,44.5],[-82.5,44.8]])expect(probe(x,y).depthM>0).toBe(width===512)
  expect(f.groundElevationM).toEqual(elevation)
  expect(f.shoreline!.count).toBe(0)
  expect(f.active).toBeFalse()
  expect(f.wave.every(x=>x===0)).toBeTrue()
  // Exercise actual substeps, including drag and Coriolis, far from the lakes.
  f.apply({kind:'tsunami',lon:-150,lat:5,radiusDeg:4,bearingDeg:70,strength:1})
  for(let i=0;i<6;i++)f.step(.04)
  expect(f.wave.some(v=>v!==0)).toBeTrue()
  for(const [x,y] of [[51,39],[-87,47.6],[-86.8,44.5],[-82.5,44.8]]) {
    const p=probe(x,y)
    if(p.depthM>0) expect(p.levelChangeM).toBe(0)
  }
  elevation[5] += 1
  expect(earthForceWaters(elevation)).toBeUndefined()
})

const width=64,height=32, n=width*height
const index=(x:number)=>16*width+x
const anchor=(x:number):[number,number]=>[(x+.5)*360/width-180,90-16.5*180/height]
const grid = () => {
  const elevation=new Float32Array(n).fill(300)
  for(let x=5;x<10;x++)elevation[index(x)]=x*20-120
  elevation[index(12)]=-100
  elevation[index(15)]=-50
  const waterBasins: WaterBasin[]=[{seeds:[anchor(7)],levelM:100},{seeds:[anchor(12)],levelM:-25}]
  return {width,height,elevation,oceanSeeds:[],waterBasins}
}

test('uniform lakes stay flat across zero and positive bed heights, including transported frames',()=>{
  const options=grid(), field=createPlanetForces(options)
  const publish=createForcePublisher(), reader=createForceReader()
  const packet=publish(field), copy=reader.read(packet)
  expect(copy.waterDatumM).toEqual(field.waterDatumM)
  expect(copy.waterDatumM).not.toBe(field.waterDatumM)
  expect(publish(field).planes.waterDatumM).toBeUndefined()
  const plane=new Float32Array(4*width)
  packWaterPlane(plane,Int32Array.from({length:width},(_,i)=>i),Int32Array.of(16),copy,'level')
  for(let x=5;x<10;x++){
    expect([...plane.slice(4*x,4*x+4)]).toEqual([100,0,0,0])
    expect(copy.water[index(x)]).toBe(100-options.elevation[index(x)])
  }
  expect(plane[4*12]).toBe(-25)
  expect(copy.water[index(12)]).toBe(75)
  expect(copy.water[index(15)]).toBe(0)
  const old=field.water.slice()
  options.waterBasins.length=0
  options.elevation.fill(-3000)
  field.apply({kind:'uplift',lon:anchor(8)[0],lat:anchor(8)[1],radiusDeg:6,strength:.01})
  expect(field.wave[index(8)]).toBeGreaterThan(0)
  field.reset()
  expect(field.water).toEqual(old)
  expect(field.wave.every(v=>v===0)).toBeTrue()
  expect(reader.read(publish(createPlanetForces({width,height}))).waterDatumM).toBeUndefined()
})

test('reject an artificial dam break, nonphysical levels and a dry seed',()=>{
  const g=grid(), same={levelM:105,seeds:[anchor(9)]}
  for(const waterBasins of [[...g.waterBasins,same],[same,...g.waterBasins]])
    expect(()=>createPlanetForces({...g,waterBasins})).toThrow('conflicting')
  expect(()=>createPlanetForces({...g,oceanSeeds:[anchor(12)]})).toThrow('conflicting')
  expect(()=>createPlanetForces({...g,oceanSeeds:undefined})).toThrow('oceanSeeds')
  for(const levelM of [NaN,Infinity,-Infinity,99999])
    expect(()=>createPlanetForces({...g,waterBasins:[{...same,levelM}]})).toThrow('basin level')
  expect(()=>createPlanetForces({...g,waterBasins:[{...same,seeds:[anchor(0)]}]})).toThrow('submerged')
  g.elevation[index(7)]=NaN
  expect(()=>createPlanetForces(g)).toThrow('submerged')
  expect(earthForceWaters(g.elevation)).toBeUndefined()
})
