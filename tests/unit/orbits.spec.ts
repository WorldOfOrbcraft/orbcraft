import {test,expect} from 'bun:test'
import {ellipticOrbit, surfaceObserver, stellarOccultation, groundIrradiance} from '../../src/simulation/orbits.ts'
import {solarAltitude} from '../../src/guides/terminator.ts'

test('tilted circular orbit repeats and reverses from a single epoch',()=>{
  const {at,periodS} = ellipticOrbit({semiMajorAxisM:2,mu:8,eccentricity:0,inclinationDeg:90})
  expect(periodS).toBeCloseTo(2*Math.PI,12)
  for(const t of [-.25,.25,100.25]) {
    const state = at(t*periodS)
    expect(state.positionM[2]).toBeCloseTo(2*Math.sign(t),10)
    expect(state.velocityMps[0]).toBeCloseTo(-2*Math.sign(t),10)
  }
})
test('eccentric orbits satisfy vis-viva and reach both apsides',()=>{
  for (const eccentricity of [.6,.99,.99999]) {
    const {at,periodS} = ellipticOrbit({semiMajorAxisM:10,mu:20,eccentricity,ascendingNodeDeg:31,argumentOfPeriapsisDeg:41})
    expect(at(0).distanceM).toBeCloseTo(10*(1-eccentricity),11)
    expect(at(periodS/2).distanceM).toBeCloseTo(10*(1+eccentricity),11)
    for(const t of [.0001,.03,.2,.91]) {
      const {positionM,velocityMps,distanceM} = at(t*periodS)
      expect(Math.hypot(...positionM)).toBeCloseTo(distanceM,10)
      expect(Math.hypot(...velocityMps)**2).toBeCloseTo(20*(2/distanceM-.1),8)
    }
  }
})
test('topocentric altitude includes parallax and approaches distant map guides',()=>{
  const site=[30,15]
  const see=surfaceObserver({periodS:-100,tiltDeg:24},25,site as [number, number],1)
  const star=see([1e12,0,0])
  expect(star.subpoint[0]).toBeCloseTo(90)
  expect(star.altitudeDeg).toBeCloseTo(solarAltitude(star.subpoint,site as [number, number]),8)
  expect(see([2,0,0]).altitudeDeg).toBeLessThan(star.altitudeDeg)
})
test('total, annular, partial, background and night cases',()=>{
  const see=surfaceObserver({periodS:100},0,[0,0],1)
  const sun=see([101,0,0])
  const cover=(point: import('../../src/simulation/orbits').OrbitVector,r: number)=>stellarOccultation(sun,1,see(point),r).fraction
  expect(cover([11,0,0],.2)).toBe(1)
  expect(cover([11,0,0],.05)).toBeCloseTo(.25,4)
  expect(cover([201,0,0],5)).toBe(0)
  expect(cover([11,1,0],.1)).toBe(0)
  expect(cover([11,.1,0],.1)).toBeCloseTo(2/3-Math.sqrt(3)/(2*Math.PI),4)
  expect(groundIrradiance(sun,4*Math.PI*1e4,.75)).toBeCloseTo(.25)
  expect(groundIrradiance(see([-101,0,0]),1e8)).toBe(0)
})
test('reject invalid orbits and sites',()=>{
  for (const eccentricity of [-1,1,NaN]) expect(()=>ellipticOrbit({mu:1,semiMajorAxisM:1,eccentricity})).toThrow()
  expect(()=>surfaceObserver({periodS:0},0,[0,0],1)).toThrow()
})
