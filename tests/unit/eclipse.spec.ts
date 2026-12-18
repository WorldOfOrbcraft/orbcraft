import {test, expect} from 'bun:test'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {createEclipseField,eclipseVisibility,type PlanetDisc} from '../../src/gpu/planetDiscs'
import {rasterPlanetDisc} from '../../src/gpu/discs/canvas'
import {createEarthLighting} from '../../src/geodesy/earthLighting'
import {solarBody} from '../../src/solar/catalog'
import {WGS84} from '../../src/geodesy/ellipsoid'
import {RAD} from '../../src/core/angles'

const body=(z:number,radius:number,x=0,y=0)=>({x,y,z,radius})
const parallel={x:0,y:0,z:1,angularRadius:.01}
const star=body(1000,10)
test('the envelope rejects night-side, lateral, embedded and background spheres, including the star',()=>{
  expect(createEclipseField(1,star,[star,body(-4,1),body(45,1,2.8),body(4,4),body(1300,25),body(1000,1)])).toBeUndefined()
  expect(createEclipseField(1,star,[body(50,1,2.4)])?.count).toBe(1)
  expect(createEclipseField(1,parallel,[body(50,1,2.49)])?.count).toBe(1)
  for(const r of [0,NaN,Infinity])expect(()=>createEclipseField(r,star,[])).toThrow(RangeError)
  expect(()=>createEclipseField(1,body(10,12),[])).toThrow(RangeError)
  expect(()=>createEclipseField(1,{...parallel,angularRadius:Math.PI},[])).toThrow(RangeError)
})
test('finite source, parallel source, annular and total transits, grazing and overlapping shadows',()=>{
  const moon=body(11,10*Math.sin(.005))
  const e=createEclipseField(1,parallel,[moon])!
  expect(eclipseVisibility(e,0,0,1)).toBeCloseTo(.75,6)
  const equal=createEclipseField(1,parallel,[body(11,10*Math.tan(.01),10*Math.tan(.01))])!
  // Same angular radius, centres one radius apart.
  expect(eclipseVisibility(equal,0,0,1)).toBeCloseTo(1-(2/3-Math.sqrt(3)/(2*Math.PI)),6)
  const total=createEclipseField(1,star,[body(60,1),moon])!
  expect(eclipseVisibility(total,0,0,1)).toBe(0)
  expect(eclipseVisibility(total,.85,0,Math.sqrt(1-.85**2))).toBeGreaterThan(.26)
  expect(eclipseVisibility(e,.5,0,1)).toBe(1)
  const repeated=createEclipseField(1,parallel,[moon,moon])!
  expect(eclipseVisibility(repeated,0,0,1)).toBe(eclipseVisibility(e,0,0,1))
  const capped=createEclipseField(1,parallel,[moon,moon,moon,moon,moon,body(10,1)])!
  expect([capped.count,capped.omitted,eclipseVisibility(capped,0,0,1)]).toEqual([4,2,0])
})
test('the shadow is independent of length units and follows the caster, not the texture',()=>{
  for(const u of [1/1e9,1,1e6]){
    const e=createEclipseField(u,body(1000*u,10*u),[body(12*u,.2*u,.52*u)])!
    expect(eclipseVisibility(e,.52,0,.85)).toBe(0)
    expect(eclipseVisibility(e,-.52,0,.85)).toBe(1)
  }
  const disc:PlanetDisc={x:.5,y:.5,radius:70,angle:0,seed:0,biome:'metal',color:'#999999',accent:'#999999',shadow:'#666666',light:[0,0,1],natural:true}
  const out=new Uint8ClampedArray(4)
  const read=()=>{
    rasterPlanetDisc(disc,{left:0,top:0,width:1,height:1,step:1},out)
    return out[0]
  }
  for(const perspective of [false,true]){
    if(perspective)disc.lens={center:[0,0,-3],x:.5,y:.5,focal:192,axes:[[0,0,-1],[0,1,0],[1,0,0]]}
    for(const angle of [0,1.2,3]){
      disc.angle=angle
      disc.eclipse=undefined
      const open=read()
      expect(open).toBeGreaterThan(65)
      disc.eclipse=createEclipseField(1,star,[body(5,.3)])!
      expect(read()).toBeLessThan(open*.3)
      disc.eclipse=createEclipseField(1,star,[body(5,.3,.7)])!
      expect(read()).toBe(open)
    }
  }
})

const file=process.env.ORBCRAFT_EARTH_LIGHTING??resolve(import.meta.dir,'../../../worldoforbcraft.github.io/assets/lighting/earth.bin')
const real=existsSync(file)?test:test.skip
real('NASA WGS84 central lines: April 2024 totality and October 2023 annularity with the archived DE440s lighting',async()=>{
  const lighting=createEarthLighting(await Bun.file(file).arrayBuffer())
  function direction([lon,lat]:number[],range:number,naif:number){
    const c=range*Math.cos(lat*RAD)
    return {x:c*Math.cos(lon*RAD),y:c*Math.sin(lon*RAD),z:range*Math.sin(lat*RAD),radius:solarBody(naif)!.radiusM!/1000}
  }
  function fraction(at:string,longitude:number,latitude:number){
    const e=lighting(Date.parse(at))
    const shadow=createEclipseField(WGS84.a/1000,direction(e.sun,e.sunDistanceKm,10),[direction(e.moon,e.moonDistanceKm,301)])
    if(!shadow)return 1
    const f=WGS84.f, c=Math.cos(latitude*RAD),s=Math.sin(latitude*RAD),n=1/Math.sqrt(1-f*(2-f)*s*s)
    return eclipseVisibility(shadow,n*c*Math.cos(longitude*RAD),n*c*Math.sin(longitude*RAD),n*s*(1-f)**2)
  }
  // https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2024Apr08Tpath.html 18:54 UT
  const at='2024-04-08T18:54:00Z',lon=-92-17.6/60,lat=35+39.2/60
  expect(fraction(at,lon,lat)).toBe(0)
  expect(fraction(at,lon+6,lat)).toBeGreaterThan(.025)
  expect(fraction(at,10,35)).toBe(1)
  expect(fraction('2024-04-09T18:54:00Z',lon,lat)).toBe(1)
  // https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2023Oct14Apath.html 17:30 UT, diameter ratio 0.951
  const annular=fraction('2023-10-14T17:30:00Z',-89-3.4/60,18+41.8/60)
  expect(annular).toBeCloseTo(1-.951**2,2)
})
