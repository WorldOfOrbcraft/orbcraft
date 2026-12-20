// Consume only published subpaths. No renderer, DOM or game workspace required.
import assert from 'node:assert/strict'
import {voxelImpact,contactFrame,impactPulse,angularClosure} from '@dajiaohuang/orbcraft/physics/voxel-impact'
import {impactFluid} from '@dajiaohuang/orbcraft/physics/impact-fluid'
import {resolveDebrisCopy,debrisAngularMomentum,debrisMomentum} from '@dajiaohuang/orbcraft/physics/debris-contacts'
import {specificImpactEnergy,shockMelt} from '@dajiaohuang/orbcraft/physics/impact-heat'

const a={id:1,radius:100,mass:1.2e10,position:[-100,0,0],velocity:[4500,800,0],angle:0,spin:.001,strength:1}
const b={...a,id:2,position:[100,0,0],velocity:[-4500,-800,250]}
const options={splitSpeed:1000,gravity:6.6743e-11,seed:42,ejectaShare:.5}
const parts=voxelImpact(a,b,[3,4,5,6,7,8,9,10],options)
assert.ok(angularClosure(a,b,parts)<1e-10)
const debris=parts.map(({id,mass,radius,position:[x,y,z],velocity:[vx,vy,vz],angle,spin,aspect})=>
  ({id,mass,radius,x,y,z,vx,vy,vz,angle,spin,aspect:aspect??1}))
const frame=contactFrame(a,b)
const {energy}=impactPulse(a.mass,b.mass,frame)
const fluid=impactFluid(specificImpactEnergy(energy,a.mass+b.mass)*(1-options.ejectaShare),
  Math.abs(frame.normalSpeed)/frame.speed,options.seed)
const shares=shockMelt(debris,fluid.melt,{x:0,y:0,z:0})
const mean=debris.reduce((s,p,i)=>s+p.mass*shares[i],0)/(a.mass+b.mass)
assert.ok(fluid.melt>0&&Math.abs(mean-fluid.melt)<1e-8)
const {pieces,changed}=resolveDebrisCopy(debris,options.gravity)
const ref=debrisMomentum(debris),after=debrisMomentum(pieces)
assert.ok(Math.hypot(...ref.map((v,i)=>v-after[i]))<1e-12*(a.mass+b.mass)*frame.speed)
assert.ok(Math.abs(debrisAngularMomentum(pieces)/debrisAngularMomentum(debris)-1)<1e-10)
console.log({fragments:parts.length,changed,mean,fluid})