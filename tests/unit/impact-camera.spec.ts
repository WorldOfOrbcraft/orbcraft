import {expect,test} from 'bun:test'
import {impactCamera,orbitalCamera} from '../../src/simulation/impactCamera'
import {locateOnPlanetDisc,projectOnPlanetDisc} from '../../src/gpu/discs/coordinates'
import {emptySample,sampleLens,sphereBounds} from '../../src/gpu/discs/lens'

const base={width:1152,height:648}
const a={x:0,y:0,z:0,radius:60}
const b={x:120,y:0,z:0,radius:60}
test('a perspective lens sees the incoming surface grow and keeps the horizon visible',()=>{
  const sizes:number[]=[]
  for(const d of [580,320,240,150,120]){
    const camera=impactCamera({...base,a,b:{...b,x:d},angle:'surface'})
    const ground=camera.sphere(a)!,incoming=camera.sphere({...b,x:d})!
    expect(ground).toBeDefined();expect(incoming).toBeDefined()
    const hit=emptySample()
    let start=Infinity,count=0
    for(let y=0;y<base.height;y++){
      if(sampleLens(ground,576,y,hit)&&hit.d2<=1)start=Math.min(start,y)
      if(sampleLens(incoming,576,y,hit)&&hit.d2<=1)count++
    }
    expect(start).toBeGreaterThan(322)
    expect(start).toBeLessThan(base.height)
    expect(count).toBeGreaterThan(5)
    sizes.push(count)
  }
  expect(sizes).toEqual([...sizes].sort((x,y)=>x-y))
})
test('true tangent aperture and ray intersection with an off-axis sphere',()=>{
  const camera=orbitalCamera({...base,fov:60,direction:{x:0,y:0,z:-1},eye:{x:0,y:0,z:180},up:{x:0,y:-1}})
  const lens=camera.sphere(a)!
  expect(sphereBounds(lens,1,1152,648)!.right).toBe(Math.ceil(576+camera.focal/Math.sqrt(8))+2)
  expect(camera.project({x:0,y:0,z:199})).toBeUndefined()
  expect(camera.sphere({...a,z:300})).toBeUndefined()
  expect(camera.sphere({...a,x:1e6})).toBeUndefined()
  const o={...a,x:45,y:-12,z:23},l=camera.sphere(o)!,s=emptySample()
  for(let y=0;y<base.height;y+=23)for(let x=0;x<base.width;x+=29){
    const r=camera.ray(x,y),eye=camera.eye
    const dx=eye.x-o.x,dy=eye.y-o.y,dz=eye.z-o.z
    const dot=r.x*dx+r.y*dy+r.z*dz
    const disc=dot*dot-(dx*dx+dy*dy+dz*dz-o.radius**2)
    expect(sampleLens(l,x,y,s)&&s.d2<1).toBe(disc>0)
    if(disc<=0)continue
    const dist=-dot-Math.sqrt(disc)
    expect(s.x).toBeCloseTo((dx+r.x*dist)/60,9)
    expect(s.y).toBeCloseTo(-(dy+r.y*dist)/60,9)
    expect(s.z).toBeCloseTo((dz+r.z*dist)/60,9)
  }
})
test('the same pinhole projects and locates marks despite oblique approach, roll and axial tilt',()=>{
  for(const angle of ['surface','close','chase'] as const){
    const camera=impactCamera({...base,a,b:{...b,y:33,z:55},angle,pitch:3,yaw:2})
    const disc={...a,angle:1.1,pitch:.41,lens:camera.sphere(a)!}
    let count=0
    for(let y=16;y<648;y+=19)for(let x=30;x<1152;x+=29) {
      const p=locateOnPlanetDisc(disc,x,y)
      if(!p)continue
      const v=projectOnPlanetDisc(disc,p.lon,p.lat)
      expect(v.depth).toBeGreaterThan(0)
      expect(v.x).toBeCloseTo(x,6);expect(v.y).toBeCloseTo(y,6)
      count++
    }
    expect(count).toBeGreaterThan(30)
  }
})
test('camera scale, large translations, poles and unequal worlds never put the eye inside the collider',()=>{
  for(const k of [.01,1,10000])for(const r of [.01,.24,1,7,900]){
    const A={x:1e4,y:5,z:-8,radius:k},B={...A,z:A.z+k*(1+r),radius:r*k}
    const camera=impactCamera({...base,a:A,b:B,angle:'surface'})
    for(const p of [A,B]){
      const e=camera.eye
      expect(Math.hypot(e.x-p.x,e.y-p.y,e.z-p.z)).toBeGreaterThan(p.radius)
      expect(camera.sphere(p)).toBeDefined()
    }
  }
  expect(()=>impactCamera({...base,a,b,angle:'close',zoom:0})).toThrow(RangeError)
})
