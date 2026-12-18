import {expect, test} from 'bun:test'
import {advanceCollisions, predictTrajectory} from '../../src/simulation/collisions'
import {orbitalFieldVelocity, validOrbitalField, type OrbitalField} from '../../src/simulation/orbitalTools'

const field = (kind: OrbitalField['kind']): OrbitalField =>
  ({id:1,kind,x:0,y:0,radius:300,strength:30})

test('orbital fields use smooth finite support and predictable directions', () => {
  const gravity = field('gravity'), repulsion = field('repulsion'), vortex = field('vortex'), damping = field('damping')
  expect(orbitalFieldVelocity(100,0,0,0,[gravity],1)[0]).toBeCloseTo(-30)
  expect(orbitalFieldVelocity(100,0,0,0,[repulsion],1)[0]).toBeCloseTo(30)
  expect(orbitalFieldVelocity(100,0,0,0,[vortex],1)[1]).toBeCloseTo(30)
  expect(orbitalFieldVelocity(0,0,200,-20,[{...damping,strength:Math.LN2}],2)).toEqual([50,-5])
  expect(orbitalFieldVelocity(300,0,5,7,[gravity,repulsion,vortex,damping],1)).toEqual([5,7])
  expect(orbitalFieldVelocity(0,0,0,0,[gravity,vortex],1)).toEqual([0,0])
  expect(() => validOrbitalField({...gravity,radius:0})).toThrow()
  expect(() => validOrbitalField({...gravity,strength:2001})).toThrow()
})

test('pinned contacts retain a massive anchor and give correct elastic reflection', () => {
  const anchor = {id:10,x:20,y:0,vx:200,vy:8,radius:5,mass:1}
  const mobile = {id:11,x:0,y:0,vx:100,vy:0,radius:3,mass:100}
  const opts = {fixedIds:[10],gravity:0,restitution:1,splitSpeed:10}
  const {bodies,impacts} = advanceCollisions([anchor,mobile],.25,opts)
  expect(bodies[0]).toEqual({...anchor,vx:0,vy:0})
  expect(bodies[1].vx).toBeCloseTo(-100)
  expect(impacts[0]).toMatchObject({kind:'bounce',time:.12,fragments:[]})
  const predicted = predictTrajectory([anchor,mobile],11,.25,1,opts)
  expect(predicted.impact).toEqual(impacts[0])
  expect(predicted.points).toEqual([[0,0],[12,0]])
  const increasingGravity = advanceCollisions([anchor,{...mobile,x:-300,vx:0}],.25,{...opts,gravity:4000})
  expect(increasingGravity.bodies[0].x).toBe(20)
  expect(increasingGravity.bodies[1].vx).toBeGreaterThan(0)
})

test('field prediction and collision integrator share the same actual path', () => {
  const body = {id:1,x:100,y:13,vx:17,vy:-9,radius:2,mass:1}
  const options = {fields:[field('gravity'),{...field('vortex'),id:2}],gravity:0}
  const expected = predictTrajectory([body],1,1/120,20,options).points
  let actual = body
  for (const point of expected.slice(1)) {
    actual = advanceCollisions([actual],1/120,options).bodies[0]
    expect([actual.x,actual.y]).toEqual(point)
  }
})
