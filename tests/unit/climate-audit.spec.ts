import {test, expect} from 'bun:test'
import {illustrativeClimate,dailyInsolation, periodInsolation, solarLongitudeAt} from '../../src/simulation/climate'

test('orbital calculations reject non-finite stellar flux', () => {
  const orbit = {solarConstantWm2: 0, obliquityDeg: 23, eccentricity: 0, perihelionLongitudeDeg: 0}
  expect(dailyInsolation(0, 0, orbit)).toBe(0)
  for (const solarConstantWm2 of [Infinity, -Infinity, NaN]) {
    const invalid = {...orbit, solarConstantWm2}
    expect(() => dailyInsolation(0, 0, invalid)).toThrow(RangeError)
    expect(() => periodInsolation(0, invalid)).toThrow(RangeError)
    expect(() => solarLongitudeAt(0, invalid)).toThrow(RangeError)
  }
})

test('insolation validates geometry, period budgets and periodic time',()=>{
  const orbit={solarConstantWm2:1361,obliquityDeg:23,eccentricity:.01,perihelionLongitudeDeg:12}
  for(const x of [NaN,Infinity,-Infinity]){
    expect(()=>solarLongitudeAt(x,orbit)).toThrow(RangeError)
    expect(()=>dailyInsolation(0,x,orbit)).toThrow(RangeError)
  }
  for(const x of [91,-91,NaN,Infinity]){
    expect(()=>dailyInsolation(x,0,orbit)).toThrow(RangeError)
    expect(()=>periodInsolation(x,orbit)).toThrow(RangeError)
  }
  for(const x of [-90,90]) expect(Number.isFinite(dailyInsolation(x,0,orbit))).toBe(true)
  for(const x of [0,-1,1.5,NaN,Infinity,60000001]){
    expect(()=>periodInsolation(0,orbit,x,1)).toThrow(RangeError)
    expect(()=>periodInsolation(0,orbit,1,x)).toThrow(RangeError)
  }
  expect(periodInsolation(0,orbit,12,1)).toHaveLength(12)
  expect(solarLongitudeAt(1e12,orbit)).toBe(solarLongitudeAt(0,orbit))
  const grid={width:3,height:3,values:new Float32Array(9),bounds:[-180,-90,180,90] as [number,number,number,number]}
  for(const key of ['albedo','heatTransport']) for(const value of [NaN,Infinity,-.01,1.01])
    expect(()=>illustrativeClimate(grid,{orbit,radiusM:6371000,[key]:value})).toThrow('albedo and heat transport')
})
