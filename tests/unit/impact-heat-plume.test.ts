import {expect,test} from 'bun:test'
import {blanketLight} from '../../src/physics/shockPlume'
import {DRAPER_K} from '../../src/physics/impact/cooling'
import {PLUME_TABLE_LIMIT,blanketEnd,createImpactPlumes,domeEnd,groundOf,impactPlume,plumeEnd,plumeTables} from '../../src/physics/impact/plume'

// Plume lifecycle in SI, ported from Doomsday tests/plume-swarm.test.ts (groups 4 to 8). One game length unit was 1e5 m.
const U = 1e5, EARTH_KG = 5.972e24, SIGMA = 5.670374e-8
const earth = (x:number,material?:string) => ({x:x*U,y:0,z:0,radiusM:6371e3,massKg:EARTH_KG,densityKgM3:5514,material})
const small = (x:number) => ({x:x*U,y:0,z:0,radiusM:500e3,massKg:.02*EARTH_KG,densityKgM3:.6*5514})
// 8.33 km/s, the impactor's mass at that speed; `scale` multiplies the energy.
const hit = (x:number,scale = 1) => ({x:x*U+6371e3,y:0,z:0,speedMs:8333,energyJ:.5*small(0).massKg*8333**2*scale})
const radiated = (lights:{radius:number,temperatureK:number,emissivity:number}[]) =>
  lights.reduce((sum,l) => sum+SIGMA*l.temperatureK**4*l.emissivity*4*Math.PI*l.radius**2,0)

test('plume tables of identical impacts are shared and bounded', () => {
  plumeTables.clear()
  const first = impactPlume(hit(0),earth(0),small(0))!
  expect(impactPlume(hit(0),earth(0),small(0))).toBe(first)
  // The contact's place and the impactor's position are not inputs: the same impact elsewhere is the same table.
  expect(impactPlume({...hit(5000),energyJ:hit(0).energyJ,speedMs:hit(0).speedMs},earth(5000),small(5000))).toBe(first)
  expect(impactPlume(hit(0,1.01),earth(0),small(0))).not.toBe(first)
  expect(plumeTables.size).toBe(2)
  for (let i = 0; i < 2*PLUME_TABLE_LIMIT; i++) impactPlume(hit(0,2+i/10),earth(0),small(0))
  expect(plumeTables.size).toBe(PLUME_TABLE_LIMIT)
  // The most recent stay, the oldest were rebuilt.
  const last = impactPlume(hit(0,2+(2*PLUME_TABLE_LIMIT-1)/10),earth(0),small(0))!
  expect(impactPlume(hit(0,2+(2*PLUME_TABLE_LIMIT-1)/10),earth(0),small(0))).toBe(last)
  expect(impactPlume(hit(0),earth(0),small(0))).not.toBe(first)
  expect(impactPlume(hit(0),earth(0),small(0))!.massKg).toBe(first.massKg)
})

test('a breakup of a gas giant or a star draws no silicate plume, a solid world still does', () => {
  expect(groundOf()).toBe('rock')
  for (const m of ['rock','ocean','ice','ocean-world']) expect(groundOf(m)).toBe('rock')
  for (const m of ['gas','star']) expect(groundOf(m)).toBe('none')
  expect(impactPlume(hit(0),earth(0,'ocean'),small(0))).toBeDefined()
  expect(impactPlume(hit(0),earth(0,'gas'),small(0))).toBeUndefined()
  // Bad inputs: no plume, no throw.
  expect(impactPlume({...hit(0),energyJ:0},earth(0),small(0))).toBeUndefined()
  expect(impactPlume({...hit(0),speedMs:NaN},earth(0),small(0))).toBeUndefined()
  expect(impactPlume(hit(0),{...earth(0),massKg:0},small(0))).toBeUndefined()
  expect(impactPlume(hit(0),earth(0),{...small(0),densityKgM3:-1})).toBeUndefined()
  // A gas giant's breakup does not keep a plume, and its blanket light is not there hours later; a rock world's is.
  const lights = (material:string) => {
    const plumes = createImpactPlumes()
    plumes.add(hit(0),earth(0,material),small(0),0)
    return {size:plumes.size,hours:plumes.glows(1.5*3600).length,early:plumes.glows(30).length}
  }
  expect(lights('gas')).toEqual({size:0,hours:0,early:0})
  const rock = lights('ocean')
  expect(rock.size).toBe(1)
  expect(rock.early).toBeGreaterThan(0)
  expect(rock.hours).toBe(1)
})

test('plume ends: the dome falls back or cools, the blanket outlasts it, the light ends with both', () => {
  const plume = impactPlume(hit(0),earth(0),small(0))!
  expect(domeEnd(plume)).toBeLessThanOrEqual(plume.lifetimeS)
  expect(blanketEnd(plume)).toBeGreaterThan(domeEnd(plume))
  expect(plumeEnd(plume)).toBe(Math.max(domeEnd(plume),blanketEnd(plume)))
})

test('lights fade smoothly to the Draper point', () => {
  const plume = impactPlume(hit(0),earth(0),small(0))!, end = blanketEnd(plume)
  const plumes = createImpactPlumes()
  plumes.add(hit(0),earth(0),small(0),0)
  const at = (seconds:number) => plumes.glows(seconds)
  const contact = {x:hit(0).x,y:0,z:0}
  // While it is hot the light is the library's, untouched.
  const hot = at(1800), raw = blanketLight(plume,1800,contact,1)!
  expect(hot.at(-1)!.emissivity).toBe(raw.emissivity)
  // A minute before the end the crust is a hair above the Draper point: the light is a sliver of the library's, not a step.
  const late = at(end-60), lateRaw = blanketLight(plume,end-60,contact,1)!
  expect(late).toHaveLength(1)
  expect(late[0].temperatureK).toBeGreaterThan(DRAPER_K)
  expect(late[0].emissivity).toBeLessThan(1e-3*lateRaw.emissivity)
  expect(radiated(late)).toBeLessThan(1e-3*radiated(at(end-3600)))
  expect(at(end+1)).toHaveLength(0)
})

test('a full plume table gives up the plume that radiates least, not the oldest', () => {
  const plumes = createImpactPlumes({limit:2})
  const x = [0,10000,20000]
  plumes.add(hit(x[0],1000),earth(x[0]),small(x[0]),0)
  plumes.add(hit(x[1],1),earth(x[1]),small(x[1]),18)
  expect(plumes.size).toBe(2)
  plumes.add(hit(x[2],1000),earth(x[2]),small(x[2]),36)
  expect(plumes.size).toBe(2)
  const lights = plumes.glows(54)
  const owner = (l:{x:number}) => x.findIndex(c => Math.abs(l.x-c*U) < 5000*U)
  expect(new Set(lights.map(owner))).toEqual(new Set([0,2]))
  // Cooled plumes have nothing to give: they go before any that still glow.
  const old = createImpactPlumes({limit:2})
  old.add(hit(x[0],1000),earth(x[0]),small(x[0]),0)
  old.add(hit(x[1],1),earth(x[1]),small(x[1]),18)
  old.glows(1.8e9)
  old.add(hit(x[2],1000),earth(x[2]),small(x[2]),1.8e9)
  const left = old.glows(1.8e9+18)
  expect(new Set(left.map(owner))).toEqual(new Set([2]))
})

test('a rewind relights a cooled plume, drops one not yet born, and a replayed breakup is one plume', () => {
  const plumes = createImpactPlumes()
  const e = earth(0), s = small(0), born = 7200
  plumes.add(hit(0),e,s,born)
  const during = plumes.glows(born+900)
  expect(during.length).toBeGreaterThan(0)
  const end = blanketEnd(impactPlume(hit(0),e,s)!)+1
  expect(plumes.glows(born+end)).toHaveLength(0)
  expect(plumes.size).toBe(0)
  // Scrubbing back into its life shows the same lights, with no re-simulation to add it again.
  expect(plumes.glows(born+900)).toEqual(during)
  expect(plumes.size).toBe(1)
  // The same breakup submitted again by a replay is still one plume.
  plumes.add(hit(0),e,s,born)
  plumes.add(hit(0),e,s,born)
  expect(plumes.glows(born+900)).toEqual(during)
  // Before its birth the plume belongs to a timeline that is gone.
  plumes.sync(born-1800)
  expect(plumes.size).toBe(0)
  expect(plumes.glows(born+900)).toHaveLength(0)
  plumes.add(hit(0),e,s,born)
  expect(plumes.glows(born-900)).toHaveLength(0)
  expect(plumes.glows(born+900)).toHaveLength(0)
})

test('the light follows its pieces, then stays where it was last seen, and lengths scale with metresPerUnit', () => {
  const e = earth(0), s = small(0)
  const metres = createImpactPlumes(), km = createImpactPlumes({metresPerUnit:1000})
  const inKm = (b:{x:number,y:number,z:number,radiusM:number,massKg:number,densityKgM3:number,material?:string}) => ({...b,x:b.x/1000,y:b.y/1000,z:b.z/1000})
  const h = hit(0)
  metres.add(h,e,s,0)
  km.add({...h,x:h.x/1000,y:0,z:0},inKm(e),inKm(s),0)
  const a = metres.glows(600).at(-1)!, b = km.glows(600).at(-1)!
  expect(b.x*1000).toBeCloseTo(a.x,3)
  expect(b.radius*1000).toBeCloseTo(a.radius,3)
  expect(b.temperatureK).toBe(a.temperatureK)
  // The pieces drift 1 km/s along y; once they are gone the contact stays at its last place.
  const drifting = createImpactPlumes()
  drifting.add(h,e,s,0,t => t <= 600 ? {x:h.x,y:1000*t,z:0} : undefined)
  const early = drifting.glows(300).at(-1)!, later = drifting.glows(600).at(-1)!, gone = drifting.glows(900).at(-1)!
  expect(later.y-early.y).toBeCloseTo(300*1000,3)
  expect(gone.y).toBeCloseTo(later.y,3)
  // A contact on the struck world's centre has no outward normal: nothing is drawn.
  const none = createImpactPlumes()
  none.add({...h,x:e.x,y:e.y,z:e.z},e,s,0)
  expect(none.size).toBe(0)
  expect(() => createImpactPlumes({metresPerUnit:0})).toThrow(RangeError)
})
