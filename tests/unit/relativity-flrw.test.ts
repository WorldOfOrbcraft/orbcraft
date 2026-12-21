import {test,expect} from 'bun:test'
import {createSpacetimeEvolution} from '../../src/physics/relativity/spacetime'

const H0=0.1, density=3*H0**2/(8*Math.PI)
const grid={nx:8,halfExtent:8}
for(const radiation of [0,density]) {
  test('flat FLRW RK4 convergence with '+(radiation?'radiation':'dust'),()=>{
    function evolve(n:number) {
      const sim=createSpacetimeEvolution({grid,initialData:{kind:'flat-flrw',dust:density-radiation,radiation}})
      expect(sim.diagnostics().hamiltonianMaskedL2).toBeLessThan(1e-14)
      for(let i=0;i<n;i++) sim.step(1/n)
      const power=radiation ? 2 : 1.5
      const exact=(1+power*H0)**(1/power)
      const error=Math.abs(1/sim.field('W')[0]!-exact)
      expect(sim.diagnostics().hamiltonianMaskedL2).toBeLessThan(1e-8)
      sim.reset()
      expect(sim.field('K')[0]).toBeCloseTo(-3*H0,14)
      return error
    }
    const coarse=evolve(5), fine=evolve(10)
    expect(fine).toBeLessThan(1e-9)
    expect(coarse/fine).toBeGreaterThan(12)
  })
}
test('mixed dust and radiation retain the Friedmann constraint as the scale factor evolves',()=>{
  const sim=createSpacetimeEvolution({grid,initialData:{kind:'flat-flrw',dust:density/2,radiation:density/2}})
  for (let n=0;n<20;n++) sim.step(0.1)
  const w=sim.field('W')[0]!, H=-sim.field('K')[0]!/3
  expect(w).toBeLessThan(1)
  expect(H**2).toBeCloseTo(H0**2*(w**3+w**4)/2,10)
  expect(sim.describe()).toContain('matter-sourced')
})
test('FLRW rejects incompatible sources and negative density',()=>{
  expect(()=>createSpacetimeEvolution({grid,initialData:{kind:'flat-flrw',dust:-1,radiation:1}})).toThrow()
  expect(()=>createSpacetimeEvolution({grid,initialData:{kind:'flat-flrw',dust:1,radiation:0},matterSource:()=>undefined})).toThrow()
})
