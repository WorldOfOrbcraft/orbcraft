import {expect,test} from 'bun:test'
import {createDiskScreen,kerrShadow} from '../../src/physics/relativity'

test('far-field Kerr photons reproduce the independently calculated vacuum capture boundary',()=>{
  for(const spin of [0,.8]) {
    const screen=createDiskScreen({spin,inclinationRad:1,innerRadius:200,outerRadius:300})
    const silhouette=kerrShadow(spin,1)
    for(const alpha of [1,3,4,5,6,7,9]){
      const ray=screen.trace(alpha,-1)
      expect(ray.status).toBe((silhouette.halfHeight(alpha)??0)>1?'horizon':'escape')
    }
  }
})

test('inverse-radius evolution resolves distant disk intersections and converges with observer distance',()=>{
  const hits=[1e4,1e5,1e6].map(startRadius=>{
    const ray=createDiskScreen({spin:.8,inclinationRad:1,innerRadius:3,outerRadius:100,startRadius}).trace(10,-3)
    expect(ray.status).toBe('disk')
    expect(ray.maxInvariantError).toBeLessThan(1e-9)
    expect(ray.hit!.polarMomentum).toBeLessThan(0)
    return ray.hit!.radius
  })
  expect(Math.abs(hits[2]!-hits[1]!)).toBeLessThan(.11*Math.abs(hits[1]!-hits[0]!))
})
