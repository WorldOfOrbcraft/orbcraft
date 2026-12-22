import {expect, test} from 'bun:test'
import {firstTetraImpact} from '../../src/physics/impact/tetraSweep'
import type {TetraState} from '../../src/physics/impact/tetra'
import type {ImpactVector as V} from '../../src/physics/impact/offline'

function pair(offset: V, velocity: V): TetraState {
  const points: V[] = [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]
  return {timeS:0,steps:0,nodes:[...points.map(positionM=>({positionM,velocityMs:[0,0,0] as V})),
    ...points.map(p=>({positionM:p.map((x,i)=>x+offset[i]) as V,velocityMs:velocity}))],
    elements:[[0,1,2,3],[4,5,6,7]].map(nodes=>({nodes,material:0,referenceVolumeM3:1/6,point:{} }))} as TetraState
}

test('finds a crossing within the interval using mean velocity without mutating the state',()=>{
  const s=pair([3,0,0],[-2,0,0]), before=structuredClone(s)
  expect(firstTetraImpact(s,1)).toBe(1)
  expect(firstTetraImpact(s,.9)).toBeNull()
  expect(s).toEqual(before)
  s.nodes[4].velocityMs=[-5,0,0]
  s.nodes[5].velocityMs=[1,0,0]
  expect(firstTetraImpact(s,1)).toBe(1)
})

test('rejects misses, separating motion, and initial contact or overlap',()=>{
  expect(firstTetraImpact(pair([3,2,0],[-2,0,0]),3)).toBeNull()
  expect(firstTetraImpact(pair([3,0,0],[1,0,0]),3)).toBeNull()
  expect(firstTetraImpact(pair([1,0,0],[-1,0,0]),3)).toBeNull()
  expect(firstTetraImpact(pair([.5,0,0],[-1,0,0]),3)).toBeNull()
})

test('ignores shared nodes and degenerate elements',()=>{
  const shared=pair([3,0,0],[-2,0,0])
  shared.elements[1].nodes[0]=0
  expect(firstTetraImpact(shared,3)).toBeNull()
  const degenerate=pair([3,0,0],[-2,0,0])
  degenerate.nodes[7].positionM=[3,0,0]
  expect(firstTetraImpact(degenerate,3)).toBeNull()
})

test('widest-axis pruning matches exhaustive pair inspection for moving clouds',()=>{
  let seed=13,hits=0
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(let sample=0;sample<100;sample++){
    const state=pair([0,0,0],[0,0,0])
    const template=state.elements[0]
    state.nodes=[]
    state.elements=[]
    for(let i=0;i<8;i++){
      const origin=[random(),random(),random()]
      const velocityMs:V=[random()-.5,random()-.5,random()-.5]
      const nodes=template.nodes.map(()=>state.nodes.push({
        positionM:origin.map(x=>x+.35*random()) as V,velocityMs
      })-1) as typeof template.nodes
      state.elements.push({...template,nodes})
    }
    let earliest=Infinity
    for(const [i,a] of state.elements.entries()) for(const b of state.elements.slice(i+1)){
      earliest=Math.min(earliest,firstTetraImpact({...state,elements:[a,b]},1) ?? Infinity)
    }
    if(Number.isFinite(earliest)) hits++
    expect(firstTetraImpact(state,1)).toBe(Number.isFinite(earliest)?earliest:null)
  }
  expect(hits).toBeGreaterThan(0)
  expect(hits).toBeLessThan(100)
})
