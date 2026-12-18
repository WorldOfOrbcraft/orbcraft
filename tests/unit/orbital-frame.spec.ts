import {test,expect} from 'bun:test'
import {orbitalFrame, orbitalUnits, spatialCircularLaunch} from '../../src/simulation/orbitalTools'
import {advanceCollisions} from '../../src/simulation/collisions'

test('an orbit frame preserves 3D separation, projected anchors and the launch plane at any spin',()=>{
  for(const yaw of [-725,-35,0,63,457])for(const pitch of [-85,0,33,70,89.99]){
    const r=orbitalFrame(yaw,pitch)
    const p={x:3000,y:-70,z:671},q=r.project(p),back=r.unproject(q),land=r.atZ(q,p.z)!
    for(const key of ['x','y','z'] as const){
      expect(back[key]).toBeCloseTo(p[key],9)
      expect(land[key]).toBeCloseTo(p[key],6)
    }
    expect(Math.hypot(q.x,q.y,q.z)).toBeCloseTo(Math.hypot(p.x,p.y,p.z),9)
    expect(r.project(r.normal).z).toBeCloseTo(1,10)
  }
  expect(orbitalFrame(0,90).atZ({x:0,y:0})).toBeUndefined()
  expect(()=>orbitalFrame(NaN)).toThrow()
})
test('a tilted orbit stays circular in a scaled and translated frame with a nonzero softening length',()=>{
  const r=orbitalFrame(43,61)
  const u=orbitalUnits(1e5,1800,5.972e24),G=u.gravity
  const a={id:1,x:850,y:40,z:90,vx:-4,vy:2,vz:1,mass:1,radius:63.71}
  const v=r.unproject({x:317,y:0,z:0})
  const b={id:2,x:a.x+v.x,y:a.y+v.y,z:a.z+v.z,mass:.01,radius:10}
  const opt={gravity:G,softening:13,normal:r.normal}
  const launch=spatialCircularLaunch(a,b,opt),back=spatialCircularLaunch(a,b,{...opt,reverse:true})
  for(const k of ['x','y','z'] as const)expect(launch[k]+back[k]).toBeCloseTo(2*a[`v${k}`],10)
  const period=2*Math.PI*317/Math.hypot(launch.x-a.vx,launch.y-a.vy,launch.z-a.vz)
  let pair=[a,{...b,vx:launch.x,vy:launch.y,vz:launch.z}]
  for(let i=0;i<720;i++)pair=advanceCollisions(pair,period/720,opt).bodies as typeof pair
  const [f,g]=pair
  expect(Math.hypot(g.x-f.x,g.y-f.y,g.z-f.z)).toBeCloseTo(317,4)
  expect(()=>spatialCircularLaunch(a,b,{...opt,normal:v})).toThrow()
  expect(()=>orbitalUnits(0,1,1)).toThrow()
})
