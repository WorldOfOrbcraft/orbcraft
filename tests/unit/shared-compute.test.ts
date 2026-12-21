import {expect,test} from 'bun:test'
import {toJ2000} from '../../tools/solar/states/frame'
import {decodeWorkerJob} from '../../src/core/workerJob'
import {discOverlap} from '../../src/gpu/eclipse'
import {limbDarkenedOverlap} from '../../src/gpu/eclipseLight'
import {planarScene,scene} from '../../tools/perf/sharedFixtures'

test('grid rejection preserves seeded placement and absolute clearance at small scales',()=>{
  const planar=planarScene(20,61,130,100,.1),spatial=scene(20,61,130,100,.1,50)
  // Coordinates from the former exhaustive search. A different rejection advances the RNG.
  expect(planar[19]!.x).toBe(66.05732289097847)
  expect(spatial[19]!.z).toBe(46.87212706776336)
  for(const bodies of [planar,spatial,scene(100,20,50,50,.01)]){
    for(const a of bodies)for(const b of bodies)if(a.id<b.id){
      expect(Math.hypot(a.x-b.x,a.y-b.y,(a.z??0)-(b.z??0))).toBeGreaterThanOrEqual(a.radius+b.radius+2)
    }
  }
})

test('SPK frame conversion keeps input and rejects unsupported frames',()=>{
  const v=[0,1,0],angle=84381.448/3600*Math.PI/180
  expect(toJ2000(v,1)).toBe(v)
  expect(toJ2000(v,17)).toEqual([0,Math.cos(angle),Math.sin(angle)])
  expect(v).toEqual([0,1,0])
  expect(()=>toJ2000(v,2)).toThrow()
})

test('worker jobs retain cancellation and reject non-numeric identifiers',()=>{
  expect(decodeWorkerJob(null)).toBeUndefined()
  expect(decodeWorkerJob({id:'1'})).toBeUndefined()
  expect(decodeWorkerJob({id:0,cancel:true})).toEqual({id:0,cancel:true,request:undefined})
  const job={a:1}
  expect(decodeWorkerJob({id:1,job})?.request).toBe(job)
})

test('precomputed limb weights match direct annular integration exactly',()=>{
  for(const u of [0,.2,.6,1])for(const b of [.001,.2,1,2])for(let i=0;i<=100;i++){
    const d=i/50
    let sum=0,inner=0,last=0
    for(let k=1;k<=6;k++){
      const x=k/6,x2=x*x,area=discOverlap(x,b,d)*x2
      sum+=(1-u+u*(2/3)*((1-last)**1.5-(1-x2)**1.5)/(x2-last))*(area-inner)
      last=x2;inner=area
    }
    expect(limbDarkenedOverlap(1,b,d,u)).toBe(Math.min(1,sum/(1-u/3)))
  }
})
