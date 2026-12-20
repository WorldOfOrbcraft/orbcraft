import {expect,test} from 'bun:test'
import {radiativeCooling} from '../../src/physics/radiativeCooling'
import {MELT_ENERGY_J_PER_KG} from '../../src/physics/impact/impactFluid'
import {
  AMBIENT_ROCK_K,CURVE_LIMIT,DRAPER_K,DRAPER_RAMP_K,EJECTA_SHARE,IMPACT_MELT,MELT_K,REVEAL_ALLOWANCE_S,
  createFragmentCooling,energyForMeltShare,heatedRock,impactMeltShare,shockMelt,specificImpactEnergy,visibleShare
} from '../../src/physics/impact/cooling'

// Heating budget (SI): ported from Doomsday tests/heating.test.ts, with the game units removed.
test('space heat is the melt fraction of the dissipated centre-of-mass energy', () => {
  // Equal masses at 4 km/s: the centre-of-mass energy per kilogram is v²/8 = 2 MJ/kg.
  const v = 4000, mass = 1000, mu = mass*mass/(2*mass), energy = mu*v*v/2
  const specific = specificImpactEnergy(energy,2*mass)
  expect(specific).toBeCloseTo(2e6,3)
  expect(impactMeltShare(specific)).toBeCloseTo((1-EJECTA_SHARE)*2e6/MELT_ENERGY_J_PER_KG,12)
  // Faster contacts melt more, and the fraction saturates at complete melting.
  expect(impactMeltShare(specificImpactEnergy(9*energy,2*mass))).toBe(1)
  expect(impactMeltShare(0)).toBe(0)
})

test('the opening Earth-Mars breakup melts most of the pair', () => {
  // About 3 MJ/kg, the order of a Mars-mass impactor near Earth's escape speed (Canup 2004, Icarus 168, 433).
  expect(impactMeltShare(3.009e6)).toBeCloseTo(.792,3)
})

test('bad energy and mass degrade to no heat instead of throwing', () => {
  for (const [e,m] of [[NaN,1],[1,0],[1,-1],[-5,2],[Infinity,1],[1,NaN]] as const) expect(specificImpactEnergy(e,m)).toBe(0)
  expect(impactMeltShare(-1)).toBe(0)
  expect(impactMeltShare(NaN)).toBe(0)
  expect(impactMeltShare(1e7,{ejectaShare:2})).toBe(0)
  expect(impactMeltShare(1e7,{ejectaShare:0})).toBe(1)
  expect(impactMeltShare(1e6,{meltEnergyJPerKg:4e6,ejectaShare:0})).toBeCloseTo(.25,12)
})

test('the energy for a melt share inverts the share', () => {
  for (const share of [0,.1,.5,.792,1]) expect(impactMeltShare(energyForMeltShare(share))).toBeCloseTo(share,12)
  expect(energyForMeltShare(2)).toBe(MELT_ENERGY_J_PER_KG/(1-EJECTA_SHARE))
  expect(energyForMeltShare(.5,{ejectaShare:1})).toBe(Infinity)
  expect(Number.isNaN(energyForMeltShare(-1))).toBe(true)
})

test('heat to temperature: sensible, plateau at the melting point, then the melt warms', () => {
  const c = IMPACT_MELT.heatCapacity!, L = IMPACT_MELT.latentHeat!
  expect(heatedRock(0)).toEqual({temperatureK:AMBIENT_ROCK_K,melt:0})
  expect(heatedRock(c*500).temperatureK).toBeCloseTo(AMBIENT_ROCK_K+500,9)
  // Complete melting is exactly the library's melting energy: heat and cooling share one enthalpy.
  expect(c*(MELT_K-AMBIENT_ROCK_K)+L).toBe(MELT_ENERGY_J_PER_KG)
  const full = heatedRock(MELT_ENERGY_J_PER_KG)
  expect(full.temperatureK).toBe(MELT_K)
  expect(full.melt).toBe(1)
  const half = heatedRock(c*(MELT_K-AMBIENT_ROCK_K)+L/2)
  expect(half.temperatureK).toBe(MELT_K)
  expect(half.melt).toBeCloseTo(.5,12)
  expect(heatedRock(MELT_ENERGY_J_PER_KG+c*700).temperatureK).toBeCloseTo(MELT_K+700,9)
  // A start at or above the melting point has nothing to warm: no change.
  expect(heatedRock(1e6,{},MELT_K+1)).toEqual({temperatureK:MELT_K+1,melt:0})
  expect(heatedRock(NaN).temperatureK).toBe(AMBIENT_ROCK_K)
})

// Visible share: ported from Doomsday tests/plume-swarm.test.ts, group 6.
test('the visible share of a glow fades smoothly from the Draper point', () => {
  expect(visibleShare(DRAPER_K-50)).toBe(0)
  expect(visibleShare(DRAPER_K)).toBe(0)
  expect(visibleShare(DRAPER_K+DRAPER_RAMP_K)).toBe(1)
  expect(visibleShare(5000)).toBe(1)
  expect(visibleShare(Number.NaN)).toBe(0)
  let previous = 0
  for (let t = DRAPER_K; t <= DRAPER_K+DRAPER_RAMP_K; t += 2) {
    const v = visibleShare(t)
    expect(v).toBeGreaterThanOrEqual(previous)
    previous = v
  }
  expect(visibleShare(DRAPER_K+DRAPER_RAMP_K/2)).toBeCloseTo(.5,12)
})

// Melt follows the shock: the breakup's melt budget lands near the contact.
test('melt of a breakup concentrates on the fragments nearest the contact and keeps the mean', () => {
  const fragments = [1,2,3,4,5,6].map(i => ({id:i,x:i*10,y:0,z:0,mass:1,radiusM:2}))
  const before = JSON.stringify(fragments)
  const melt = shockMelt(fragments,.3)
  expect(JSON.stringify(fragments)).toBe(before)
  expect(melt.reduce((a,b) => a+b,0)/melt.length).toBeCloseTo(.3,9)
  // The mass-weighted centre is the stand-in contact: fragments 3 and 4 sit on it, the ends are farthest.
  expect(Math.min(melt[2],melt[3])).toBeGreaterThan(Math.max(melt[0],melt[5]))
  expect(melt.every(m => m >= 0 && m <= 1)).toBe(true)
  // A known contact moves the hot end; unequal masses weigh the mean.
  const at = shockMelt(fragments,.3,{x:10,y:0,z:0})
  expect(at[0]).toBeGreaterThan(at[5])
  const heavy = fragments.map((f,i) => ({...f,mass:i === 0 ? 10 : 1}))
  const weighted = shockMelt(heavy,.3,{x:60,y:0,z:0}), total = 15
  expect(weighted.reduce((a,m,i) => a+m*heavy[i].mass,0)/total).toBeCloseTo(.3,9)
  // A steeper decay concentrates more on the nearest.
  const steep = shockMelt(fragments,.3,{x:10,y:0,z:0},4)
  expect(steep[0]).toBeGreaterThanOrEqual(at[0])
  // Nothing to place by: the uniform share, for no positions, one fragment, or a fully molten breakup.
  expect(shockMelt([{id:1},{id:2}],.3)).toEqual([.3,.3])
  expect(shockMelt([fragments[0]],.3)).toEqual([.3])
  expect(shockMelt(fragments,1)).toEqual(fragments.map(() => 1))
  expect(shockMelt(fragments,0)).toEqual(fragments.map(() => 0))
  // The cooling table carries the per-fragment share to the light; a fragment that never melted gets no curve.
  const cooling = createFragmentCooling()
  cooling.add(fragments,0,.1)
  expect(cooling.meltOf(3)).toBeGreaterThan(cooling.meltOf(1))
  const kept = fragments.filter(f => cooling.meltOf(f.id) > 0)
  expect(kept.length).toBeLessThan(fragments.length)
  for (const f of fragments) expect(cooling.curve(f) !== undefined).toBe(cooling.meltOf(f.id) > 0)
})

// Curves are shared by melt step and size, and recently used ones outlive the churn.
test('cooling curves are shared by melt step and size and kept least-recently-used', () => {
  const cooling = createFragmentCooling()
  const frag = (id:number,radiusM:number) => ({id,radiusM})
  cooling.add([frag(1,1000),frag(2,1000),frag(3,1050)],0,.5)
  expect(cooling.curve(frag(1,1000))).toBe(cooling.curve(frag(2,1000)))
  expect(cooling.curve(frag(3,1050))).toBe(cooling.curve(frag(1,1000)))
  expect(cooling.curves).toBe(1)
  const keep = frag(1,1000), spare = frag(2,4000)
  cooling.add([spare],0,.5)
  const first = cooling.curve(keep)!, spareFirst = cooling.curve(spare)!
  let id = 100
  // 40 sizes × 16 melt steps: far more keys than the table holds.
  for (let step = 1; step <= 16; step++) {
    cooling.add([...Array(40).keys()].map(k => frag(id++,2**(k/4)*3)),0,step/16)
    // Used again after every batch, the curve stays; the one used once, before all the others, does not.
    cooling.add([keep],0,.5)
    expect(cooling.curve(keep)).toBe(first)
  }
  expect(cooling.curves).toBe(CURVE_LIMIT)
  cooling.add([spare],0,.5)
  expect(cooling.curve(spare)).not.toBe(spareFirst)
})

test('a shared curve is the library curve of the bucketed size and melt step', () => {
  const cooling = createFragmentCooling()
  cooling.add([{id:1,radiusM:1000}],0,.5)
  const curve = cooling.curve({id:1,radiusM:1000})!
  const direct = radiativeCooling({temperatureK:MELT_K,meltFraction:.5,radiusM:2**(Math.round(4*Math.log2(1000))/4),surface:'crust',material:IMPACT_MELT})
  for (const s of [0,60,3600,1e5]) expect(curve.at(s).surfaceK).toBeCloseTo(direct.at(s).surfaceK,9)
  expect(curve.secondsTo(DRAPER_K)).toBeCloseTo(direct.secondsTo(DRAPER_K),6)
  // A fragment of unknown size has no curve to ask for.
  expect(cooling.curve({id:1})).toBeUndefined()
  expect(cooling.curve({id:2,radiusM:10})).toBeUndefined()
})

// Cooled records stay for a scrub back but do not count, and a full table gives them up first.
test('cooled fragments leave the count and go before fragments still glowing', () => {
  const cooling = createFragmentCooling()
  const big = {id:1000,radiusM:1e6}, tiny = (i:number) => ({id:i,radiusM:1})
  cooling.add([big],0,1)
  cooling.add([...Array(255).keys()].map(i => tiny(i+1)),90,.0625)
  expect(cooling.size).toBe(256)
  // The small, barely molten ones cool first (the curve for 1 m at 1/16 melt reaches the Draper point sooner).
  cooling.sync(9360)
  expect(cooling.size).toBe(1)
  cooling.add([{id:5000,radiusM:1e6}],9360,1)
  // The oldest record, still glowing, is not the one that goes.
  expect(cooling.meltOf(1000)).toBe(1)
  expect(cooling.meltOf(5000)).toBe(1)
  expect(cooling.size).toBe(2)
  // Everything has cooled: nothing counts, yet the records are there for a scrub back.
  cooling.sync(180000)
  expect(cooling.size).toBe(0)
  expect(cooling.meltOf(1000)).toBe(1)
  cooling.sync(1800)
  expect(cooling.size).toBeGreaterThan(200)
  // A rewind before the breakup drops its fragments.
  cooling.sync(-1)
  expect(cooling.meltOf(1000)).toBe(0)
})

test('partial disruption exposes hot ejecta immediately without animating a phantom parent shell', () => {
  const f = {id:55,radiusM:1e5,mass:1,x:1,y:0}
  const cooling = createFragmentCooling()
  cooling.add([f],1800,.6,[],{x:0,y:0},true)
  expect(cooling.exposed(f)!.heat).toBeGreaterThan(0)
  const born = cooling.exposed(f)!.surfaceK
  expect(born).toBeLessThanOrEqual(MELT_K)
  cooling.sync(3600)
  expect(cooling.exposed(f)?.surfaceK ?? 0).toBeLessThan(born)
  cooling.sync(180)
  expect(cooling.exposed(f)).toBeUndefined()
  cooling.add([f],1800,.6,[1,2])
  expect(cooling.exposed(f)).toBeUndefined()
  expect(cooling.curve(f)).toBeDefined()
})

test('the opening of a shell waits for the reveal allowance, and fracture fronts are remembered', () => {
  const f = {id:7,radiusM:1e5}
  const waiting = createFragmentCooling(), now = createFragmentCooling()
  waiting.add([f],0,.8,[1,2])
  now.add([f],0,.8,[],undefined,true)
  // Not exposed at once: the record lasts the allowance longer than the exposed one.
  const cool = waiting.curve(f)!.secondsTo(DRAPER_K)
  expect(Number.isFinite(cool)).toBe(true)
  // Early on the fragment and both fracture fronts count; the fronts stop counting after the allowance.
  waiting.sync(10)
  expect(waiting.size).toBe(3)
  waiting.sync(cool+REVEAL_ALLOWANCE_S-1)
  now.sync(cool+REVEAL_ALLOWANCE_S-1)
  expect(waiting.size).toBe(1)
  expect(now.size).toBe(0)
  waiting.sync(cool+REVEAL_ALLOWANCE_S+1)
  expect(waiting.size).toBe(0)
  expect(waiting.melt(1)).toBe(.8)
  expect(waiting.melt(99)).toBe(0)
  const short = createFragmentCooling({revealAllowanceS:10})
  short.add([f],0,.8,[1],undefined)
  short.sync(11)
  expect(short.melt(1)).toBe(.8)
  expect(short.size).toBe(1)
  waiting.clear()
  expect(waiting.size).toBe(0)
  expect(waiting.meltOf(7)).toBe(0)
})

test('bad times and melts add nothing', () => {
  const cooling = createFragmentCooling()
  const f = {id:1,radiusM:100}
  cooling.add([f],NaN,.5)
  cooling.add([f],0,0)
  cooling.add([f],0,NaN)
  expect(cooling.meltOf(1)).toBe(0)
  cooling.sync(NaN)
  cooling.add([f],0,5)
  expect(cooling.meltOf(1)).toBe(1)
})
