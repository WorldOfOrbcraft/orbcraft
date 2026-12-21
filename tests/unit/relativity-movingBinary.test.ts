import {expect,test} from 'bun:test'
import {createSpacetimeEvolution,extractVacuumPsi4Sphere} from '../../src/physics/relativity'

test('boosted binary initial data feeds evolution, finite-radius extraction and reset',()=>{
  const sim=createSpacetimeEvolution({
    grid:{nx:20,halfExtent:6},
    initialData:{kind:'bowen-york',punctures:[
      {mass:.5,position:[-1.5,0,0],momentum:[0,-.05,0],spin:[0,0,.01]},
      {mass:.5,position:[1.5,0,0],momentum:[0,.05,0],spin:[0,0,.01]}
    ]},
    punctureMaskRadius:1.2,diagnosticMargin:2
  })
  const diagnostic=sim.initialSummary.bowenYork!
  expect(diagnostic.residualLinf).toBeLessThanOrEqual(diagnostic.tolerance)
  expect(sim.initialSummary.admMass).toBeGreaterThan(1)
  const initial=sim.field('W')
  sim.step()
  expect(sim.diagnostics().punctures).toHaveLength(2)
  const wave=extractVacuumPsi4Sphere(sim.grid,sim.snapshotFields(),{radius:3,ellMax:2})
  expect(wave.modes).toHaveLength(5)
  expect(wave.modes.every(mode=>Number.isFinite(mode.re+mode.im))).toBe(true)
  expect(wave.modes.some(mode=>Math.hypot(mode.re,mode.im)>1e-9)).toBe(true)
  sim.reset()
  expect(sim.time).toBe(0)
  expect(sim.field('W')).toEqual(initial)
})
