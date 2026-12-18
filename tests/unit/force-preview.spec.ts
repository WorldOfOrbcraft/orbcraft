import {expect,test} from 'bun:test'
import {advectedLonLat,createAdvectedForces,createForcePreview,createPlanetForces,
  reduceForceBed, type AdvectedForces, type PlanetForceEvent} from '../../src/simulation/forces'
import {epochForceBed} from '../../src/paleo/atlas'

const event=(kind:PlanetForceEvent['kind'],lon=178):PlanetForceEvent=>
  ({kind,lon,lat:9,radiusDeg:21,strength:1.45,bearingDeg:38,spin:-1})

function state(f:AdvectedForces) {
  const planes=[f.heightDelta,f.wave,f.windEast,f.windNorth,f.shake,f.heat,f.water,f.transport.east,f.transport.north]
  return {planes:planes.map(a=>Bun.hash(a)),storms:f.storms(),active:f.active,volume:f.fluidVolume()}
}

for(const material of ['ocean','gas','ice','magma','rock','star'] as const){
  test('replacing and cancelling a '+material+' gesture restores the next integrated state exactly',()=>{
    const options={width:64,height:32,material}
    const live=createAdvectedForces(options), control=createAdvectedForces(options)
    for(const f of [live,control]){
      for(const kind of ['storm','quake','tsunami','volcano','impact'] as const)f.apply(event(kind,35))
      for(let i=0;i<14;i++)f.step(1/60)
    }
    const refs=[live.wave,live.shake,live.windEast,live.transport.east], initial=state(live)
    const rev={...live.revision}, publication=live.transport.revision
    const draft=createForcePreview(live)
    const events=[event('rift'),event('impact'),event('storm')]
    draft.preview([event('heat')]);live.step(.025)
    expect(draft.preview(events)).toBe(true)
    live.step(.1)
    const shown=state(live)
    expect(shown).not.toEqual(initial)
    expect(draft.preview(events.map(e=>({...e})))).toBe(false)
    expect(state(live)).toEqual(shown)
    expect(draft.cancel()).toBe(true)
    expect(draft.cancel()).toBe(false)
    expect(state(live)).toEqual(initial)
    expect(live.revision.terrain).toBeGreaterThan(rev.terrain)
    expect(live.transport.revision).toBeGreaterThan(publication)
    ;[live.wave,live.shake,live.windEast,live.transport.east].forEach((p,i)=>expect(p).toBe(refs[i]))
    // The live velocities, CFL limit, timers, pending seismic sources, pressure,
    // vents and inverse flow must all recover, including the non-rendered state.
    for(let i=0;i<20;i++){
      if(i===8){live.apply(event('cool'));control.apply(event('cool'))}
      live.step(.03);control.step(.03)
      expect(state(live)).toEqual(state(control))
    }
  })
}

test('commit promotes the integrated trial, invalid input and a mismatched commit roll it back',()=>{
  const f=createAdvectedForces({width:64,height:32,material:'ocean'})
  const trial=createForcePreview(f), initial=state(f)
  trial.preview([event('storm')]);f.step(.18)
  expect(trial.commit([event('impact')])).toBe(false)
  expect(state(f)).toEqual(initial)
  expect(()=>trial.preview([event('storm'),{...event('heat'),lat:NaN}])).toThrow()
  expect(state(f)).toEqual(initial)
  const events=[event('impact')]
  trial.preview(events);f.step(.11)
  const after=state(f)
  expect(trial.commit(events)).toBe(true)
  expect(trial.active).toBe(false)
  expect(state(f)).toEqual(after)
  expect(trial.cancel()).toBe(false)
  expect(state(f)).toEqual(after)
})

test('plain solver checkpoints also restore after reset',()=>{
  const f=createPlanetForces({width:48,height:24,material:'rock'})
  f.apply(event('heat'));f.step(.04)
  const keep=f.checkpoint(), hot=f.heat.slice()
  f.reset();keep();expect(f.heat).toEqual(hot)
  f.apply(event('cool'));keep();expect(f.heat).toEqual(hot)
})

test('relative water bed honours grounded ice, dry depressions and the selected sea level',()=>{
  const grid={width:4,height:2,heights:new Int16Array([-5,-25,-20,-20,-500,60,6,-32768]),
    water:new Uint8Array([1,0,0,1,0,0,1,0]),ice:new Float32Array([0,0,320,.9,100,0,-1,0])}
  const h=grid.heights.slice(),w=grid.water.slice(),ice=grid.ice.slice()
  // Compare numeric values, including missing samples, independently of NaN payload bits.
  const bed=epochForceBed(grid,8)
  expect(bed).toBeInstanceOf(Float32Array)
  expect(Array.from(bed)).toEqual([-13,0,292,-28,0,52,-2,NaN])
  expect(grid).toEqual({...grid,heights:h,water:w,ice})
  expect(()=>epochForceBed({...grid,width:5},0)).toThrow()
  expect(()=>epochForceBed(grid,Infinity)).toThrow()
})

test('downsampling ignores missing cells and only propagates wholly void blocks',()=>{
  const raw=Int16Array.of(1,2,-32768,-32768,3,-32768,-32768,-32768)
  const original=raw.slice()
  const bed=reduceForceBed(raw,4,2,2)
  expect(bed).toBeInstanceOf(Float32Array)
  expect(Array.from(bed)).toEqual([2,NaN])
  expect(raw).toEqual(original)
  expect(()=>reduceForceBed(raw,4,2,3)).toThrow()
})

test('inverse transport follows the sphere across the date line and north pole',()=>{
  const out=new Float64Array(2)
  expect(advectedLonLat(179,0,Math.PI/90,0,out)).toBe(out)
  expect(out[0]).toBeCloseTo(-179,10)
  advectedLonLat(10,89,0,Math.PI/90,out)
  expect(out[1]).toBeCloseTo(89,10)
  expect(out[0]).toBeCloseTo(-170,10)
})
