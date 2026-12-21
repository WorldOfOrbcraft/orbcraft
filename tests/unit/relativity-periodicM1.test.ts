import {expect,test} from 'bun:test'
import {evolvePeriodicM1} from '../../src/physics/relativity/periodicM1'
import {AdaptiveKerrRadiation3D} from '../../src/physics/relativity/adaptiveRadiation'
import {minkowski3DMetric} from '../../src/physics/relativity/kerrFluidMetric'

test('periodic batches match shared-face finite volume evolution for all four moments',()=>{
  const n=4, state=new Float64Array(4*n**3)
  const sim=new AdaptiveKerrRadiation3D({
    lower:[0,0,0],upper:[4,8,12],minLevel:2,maxLevel:2,
    periodic:[true,true,true],metric:minkowski3DMetric(),
    initial:(x,y,z)=>({E:2+Math.sin(x+y+z),fx:0.1*x,fy:0.03*y,fz:-0.03*z}),
  })
  function pack() {
    for(const {index:[i,j,k],radiation:r} of sim.cells()){
      let p=(i*n+j)*n+k
      for(const v of [r.eK,r.fx,r.fy,r.fz]) {state[p]=v;p+=n**3}
    }
  }
  pack()
  const before=state.slice()
  const result=evolvePeriodicM1(state,{cells:[4,4,4],spacing:[1,2,3],steps:7,dt:0.1})
  expect(state).toEqual(before)
  for(let i=0;i<7;i++) sim.step(0.1)
  pack()
  for(let i=0;i<state.length;i++) expect(result[i]).toBeCloseTo(state[i]!,12)
})

test('periodic streaming wraps an axis, rejects vacuum and excessive CFL',()=>{
  const batch={cells:[3,1,1],spacing:[1,2,2],steps:1,dt:0.5} as const
  const a=Float64Array.of(1,2,3,1,2,3,0,0,0,0,0,0)
  expect(evolvePeriodicM1(a,batch).slice(0,3)).toEqual(Float64Array.of(2,1.5,2.5))
  expect(()=>evolvePeriodicM1(a,{...batch,dt:0.6})).toThrow()
  expect(()=>evolvePeriodicM1(a.fill(0),batch)).toThrow()
})
