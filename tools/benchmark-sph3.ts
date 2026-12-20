import {lcg} from '../src/core/random'
// Same-input timing of the 3-D SPH neighbour search and field operators.
// Usage: rtk bun tools/benchmark-sph3.ts [baseline-module-path]   (baseline = an earlier copy of sph3.ts to compare against)
import * as cur from '../src/physics/impact/sph3'

type Mod = typeof cur
const baseline:Mod|undefined = process.argv[2] ? await import(process.argv[2]!) : undefined

function lattice(n:number,dx:number) {
  const positions:[number,number,number][] = [],o = (n-1)/2
  const random=lcg(12345)
  const rnd = () => random()-.5
  for (let i = 0;i<n;i++) for (let j = 0;j<n;j++) for (let k = 0;k<n;k++) positions.push([(i-o+.2*rnd())*dx,(j-o+.2*rnd())*dx,(k-o+.2*rnd())*dx])
  return positions
}

function time(fn:()=>unknown,reps:number) {
  fn()
  let best = Infinity
  for (let r = 0;r<reps;r++) { const t = performance.now(); fn(); best = Math.min(best,performance.now()-t) }
  return best
}

for (const n of [16,24,32]) {
  const dx = 1,h = 1.3,pos = lattice(n,dx),N = pos.length
  const mass = 1,vec = pos.map(p => [p[1],-p[0],.5*p[2]] as number[]),val = pos.map(p => p[0]*p[0]+p[1])
  const rows:string[] = []
  const bench = (name:string,run:(m:Mod)=>unknown) => {
    const a = time(() => run(cur),5),b = baseline ? time(() => run(baseline),5) : NaN
    rows.push(`${name.padEnd(12)} now ${a.toFixed(2).padStart(8)} ms${baseline ? `  base ${b.toFixed(2).padStart(8)} ms  x${(b/a).toFixed(1)}` : ''}`)
  }
  const pairs = cur.sphPairs3(pos,h),packed = cur.sphPairsPacked3(pos,h),rho = cur.sphDensity3(pos,mass,h,pairs)
  bench('pairs',m => m.sphPairs3(pos,h))
  rows.push(`pairsPacked   now ${time(() => cur.sphPairsPacked3(pos,h),5).toFixed(2).padStart(8)} ms`)
  rows.push(`gradient pk   now ${time(() => cur.sphGradient3(pos,mass,rho,val,h,packed),5).toFixed(2).padStart(8)} ms`)
  rows.push(`smooth pk     now ${time(() => cur.sphSmooth3(pos,mass,rho,val,h,packed),5).toFixed(2).padStart(8)} ms`)
  bench('density',m => m.sphDensity3(pos,mass,h,pairs))
  bench('density+srch',m => m.sphDensity3(pos,mass,h))
  bench('gradient',m => m.sphGradient3(pos,mass,rho,val,h,pairs))
  bench('divergence',m => m.sphDivergence3(pos,mass,rho,vec,h,pairs))
  bench('curl',m => m.sphCurl3(pos,mass,rho,vec,h,pairs))
  bench('smooth',m => m.sphSmooth3(pos,mass,rho,val,h,pairs))
  bench('laplacian',m => m.sphLaplacian3(pos,mass,rho,val,h,pairs))
  bench('interpolate',m => m.sphInterpolate3(pos,mass,rho,val,h,pos))
  console.log(`N=${N} pairs=${pairs.length}\n  ${rows.join('\n  ')}`)
}
