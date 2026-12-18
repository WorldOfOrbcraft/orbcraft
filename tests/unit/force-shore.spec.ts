import {describe, expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createShoreReader} from '../../src/simulation/planetForces/shore'
import {createForcePack, updateForcePack, forcePackActive} from '../../src/gpu/discs/forcePack'
import {fieldOf, sampleField, fieldSurface} from '../../src/gpu/discs/forceCanvas'
import {packSurfaceMotion} from '../../src/gpu/surfaceMotion'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const width = 64, height = 32, n = width * height
const elevation = Float32Array.from({length:n}, (_,i) => i%width >= width*.56 && i%width < width*.65 ? 1 : -4000)
const strike = {kind:'impact', lon:0, lat:0, radiusDeg:19, strength:3, bearingDeg:90} as const

describe('physical wetting across the bed, textures and Canvas', () => {
  test('only wet-state transitions on valid ground change the shore revision', () => {
    const wet = Uint8Array.of(1,0,1,0)
    const waves = {wave:1}
    const read = createShoreReader([-1,0,-3,NaN],wet,waves)
    const first = read()
    expect(first.count).toBe(0)
    waves.wave++
    expect(read().revision).toBe(0)
    wet.set([0,1,1,1])
    waves.wave++
    expect(read()).toBe(first)
    expect(Array.from(first.cells)).toEqual([-1,1,0,0])
    expect(first.count).toBe(2)
    expect(first.revision).toBe(1)
    wet.set([1,0,1,1])
    waves.wave++
    expect(read().count).toBe(0)
    expect(first.revision).toBe(2)
  })

  test('wet and dry cells agree with water depth and replace only the changed part of a finer coast', () => {
    const forces = createPlanetForces({width,height,elevation})
    const pack = createForcePack(forces,1024,false)
    const reference = elevation.slice()
    const restore = forces.checkpoint()
    const state: Pick<PlanetDisc,'field'> = {field:{mode:'ocean',forces,seconds:0}}
    expect(fieldOf(state)).toBeUndefined()
    updateForcePack(pack,forces)
    const found = new Set<number>()
    const checkFrame = (frame:number) => {
      const s = forces.shoreline!
      updateForcePack(pack,forces)
      expect(updateForcePack(pack,forces)).toEqual({a:false,b:false,c:false,uniforms:false})
      expect(pack.hasShoreChange).toBe(s.count>0)
      const f = fieldOf(state)!
      let count = 0
      for(let i=0;i<n;i++){
        const water = Number(forces.water[i]>.01)
        const change = water-Number(elevation[i]<0)
        if(s.cells[i]!==change || pack.b[2*i+1]!==change)throw Error('Mismatched shoreline at frame '+frame+', cell '+i)
        if(change)count++
        if(found.has(change))continue
        found.add(change)
        const lon = ((i%width+.5)/width-.5)*2*Math.PI
        const lat = (.5-(Math.floor(i/width)+.5)/height)*Math.PI
        const original = change ? Number(elevation[i]<0) : .27
        sampleField(f,lon,lat)
        fieldSurface(f,lon,lat,Math.cos(lat)*Math.sin(lon),Math.sin(lat),Math.cos(lat)*Math.cos(lon),original,.2,.1,.1,0,.5)
        // Physics and packed texels above are categorical. At a texel centre the display
        // B-spline has the exact separable 1:4:1 weights, including the changed coast on both sides.
        let coverage=0
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
          const x=(i%width+dx+width)%width,y=Math.min(height-1,Math.max(0,Math.floor(i/width)+dy))
          coverage+=(dx?1:4)*(dy?1:4)*s.cells[y*width+x]/36
        }
        expect(f.wind[1]).toBeCloseTo(coverage,9)
        const expected=coverage>0?original+(1-original)*coverage:original*(1+coverage)
        expect(f.response[8]).toBeCloseTo(expected,9)
      }
      expect(s.count).toBe(count)
    }
    forces.apply(strike)
    for(let frame=0; frame<50; frame++) {
      forces.step(.05)
      checkFrame(frame)
    }
    // The first strike is at the intersection of four cells. The tapered
    // cavity leaves partial columns there. Also hit an actual centre and
    // inspect the newly exposed bed before the first inflow step.
    forces.reset()
    const x = 12, y = 16
    forces.apply({...strike,lon:(x+.5)*360/width-180,lat:90-(y+.5)*180/height})
    expect(forces.water[y*width+x]).toBeLessThan(.01)
    checkFrame(50)
    expect([...found].sort()).toEqual([-1,0,1])
    restore()
    expect(forces.shoreline!.count).toBe(0)
    updateForcePack(pack,forces)
    expect(forcePackActive(pack)).toBe(false)
    expect(fieldOf(state)).toBeUndefined()
    expect(elevation).toEqual(reference)
  })

  test('no invented coasts without elevation or on a body without a water layer', () => {
    expect(createPlanetForces({width,height}).shoreline).toBeUndefined()
    for(const material of ['ice','gas','star','rock','magma'] as const)
      expect(createPlanetForces({width,height,material,elevation}).shoreline).toBeUndefined()
    const f=createPlanetForces({width,height,elevation})
    f.apply(strike)
    for(let i=0;i<30;i++)f.step(.05)
    expect(f.shoreline!.count).toBeGreaterThan(0)
    f.reset()
    expect(f.shoreline!.count).toBe(0)
  })

  test('the same selected cells supply globe and disc motion channels', () => {
    const field = {width:2,height:2,windEast:Float32Array.of(3,0,NaN,5),windNorth:Float32Array.of(4,1,8,12)}
    const shore = {count:2,revision:1,cells:Float32Array.of(1,0,-1,0)}
    const data = new Float32Array(16)
    expect(packSurfaceMotion({data,channels:4},field,undefined,shore)).toEqual({peak:13,displaced:false})
    expect(Array.from(data)).toEqual([5,1,0,0,1,0,0,0,8,-1,0,0,13,0,0,0])
    const reduced = new Float32Array(4)
    packSurfaceMotion({data:reduced,channels:2,columns:Int32Array.of(0),rows:Int32Array.of(1,0)},field,undefined,shore)
    expect(Array.from(reduced)).toEqual([8,-1,5,1])
    expect(()=>packSurfaceMotion({data:reduced,channels:2},field)).toThrow(RangeError)
  })
})
