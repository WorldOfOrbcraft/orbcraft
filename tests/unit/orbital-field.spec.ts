import {expect,test} from 'bun:test'
import {advanceCollisions, orbitalField, circularLaunch} from '../../src/simulation/collisions'
const a={id:1,x:-41,y:5,vx:0,vy:2,radius:5,mass:3}
const b={...a,id:2,x:69,vx:10,vy:-8,mass:1}
test('two-body circular launch preserves separation with softening and a moving parent',()=>{
  for(const softening of [0,50]) for(const reverse of [true,false]){
    const opt={gravity:32000,softening}
    const [vx,vy]=circularLaunch(a,b,opt,reverse)
    let pair=[a,{...b,vx,vy}]
    for(let i=0;i<400;i++)pair=advanceCollisions(pair,1/60,opt).bodies
    expect(Math.hypot(pair[0].x-pair[1].x,pair[0].y-pair[1].y)).toBeCloseTo(110,2)
    expect(vy<a.vy).toBe(reverse)
  }
  expect(()=>circularLaunch(a,a)).toThrow()
})
test('field samples use softening and remain bounded inside a body',()=>{
  expect(orbitalField([a],a.x,a.y)).toEqual([0,0])
  expect(orbitalField([a],a.x-3,a.y-4,{gravity:125})).toEqual([9,12])
  expect(orbitalField([a],b.x,b.y,{gravity:0})).toEqual([0,0])
  expect(()=>orbitalField([],NaN,0)).toThrow()
})
