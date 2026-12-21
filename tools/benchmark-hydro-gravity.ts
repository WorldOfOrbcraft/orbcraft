import {stepHydro, type HydroState} from '../src/physics/impact/hydro'
import {treeAcceleration} from '../src/physics/impact/treeGravity'
import {median} from '../src/perf/stats'
import {execFileSync} from 'node:child_process'
import {strict as assert} from 'node:assert'

const side = Number(process.argv[2] ?? 16)
if (!Number.isInteger(side) || side < 4 || side > 40) throw RangeError('Expected side between 4 and 40')
const s: HydroState = {gravity: 1, hM: 0.8, viscosity: 1, timeS: 0, steps: 0,
  materials: [{kind:'ideal',gamma:1.4}], particles: []}
for (let i=0;i<side;i++) for (let j=0;j<side;j++) for (let k=0;k<side;k++)
  s.particles.push({positionM:[i,j,k], velocityMs:[i<side/2 ? .1 : -.1,0,0], massKg:1,
    material:0,energyJkg:1})
const theta = 0.6
const field = treeAcceleration(s,{method:'dual',symmetric:true,theta})
const maxBound = field.boundMs2.reduce((a,b)=>Math.max(a,b),0)
const policy = {theta,maxErrorMs2:2*maxBound}
const dt = 1e-4
const run = (fast:boolean) => stepHydro(s,dt,fast ? policy : undefined)
const exact = run(false), tree = run(true)
if (process.argv.includes('--compare-old')) {
  const source = execFileSync('rtk', ['proxy','git','show','30d78bdd:src/physics/impact/hydro.ts'], {encoding:'utf8'})
  const resolved = source.replace(/from '(\.\/\w+)'/g, (_, path: string) =>
    "from '" + new URL('../src/physics/impact/' + path + '.ts', import.meta.url).href + "'")
  const code = new Bun.Transpiler({loader:'ts'}).transformSync(resolved)
  const old: typeof import('../src/physics/impact/hydro') =
    await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
  assert.deepStrictEqual(old.stepHydro(s,dt),exact)
  const samples = []
  for(let i=0;i<5;i++) {
    const t=performance.now()
    old.stepHydro(s,dt)
    samples.push(performance.now()-t)
  }
  console.log({originalDirectMs:median(samples)})
}
if (tree.timeS!==dt || exact.timeS!==dt) throw Error('Unequal integration intervals')
let err2=0,ref2=0,maxDelta=0
for (let i=0;i<s.particles.length;i++) for(let k=0;k<3;k++) {
  const ref=exact.particles[i]!.velocityMs[k]!
  const delta=tree.particles[i]!.velocityMs[k]!-ref
  err2+=delta*delta
  ref2+=(ref-s.particles[i]!.velocityMs[k]!)**2
  maxDelta=Math.max(maxDelta,Math.abs(delta))
}
if (!(err2>0 && err2/ref2<0.01)) throw Error('Expected a nonzero relative RMS kick error below 10%')
const times = [[],[]] as [number[],number[]]
for(let j=0;j<5;j++) for(const fast of [j%2===0,j%2!==0]) {
  const t=performance.now()
  run(fast)
  times[Number(fast)]!.push(performance.now()-t)
}
const directMs=median(times[0])!,treeMs=median(times[1])!
console.log({particles:s.particles.length,directMs,treeMs,speedup:directMs/treeMs,
  relativeRmsKickError:Math.sqrt(err2/ref2),maxVelocityDeltaMs:maxDelta,maxBound})
