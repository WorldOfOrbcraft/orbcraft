import {createNrWaveformModes, nrRadiatedQuantities, prepareNrRadiationWindows} from '../src/physics/relativity/merger'
import {median} from '../src/perf/stats'
import assert from 'node:assert/strict'

for (const ellMax of [8, 20]) {
  const modes = []
  const times = Float64Array.from({length: 48}, (_,i)=>i/8)
  for(let ell=2;ell<=ellMax;ell++) for(let m=-ell;m<=ell;m++) modes.push({
    ell,m,re:times.map(t=>Math.sin(.25*t+ell*m)), im:times.map(t=>Math.cos(.15*t+ell+m)),
  })
  const w=createNrWaveformModes({times,modes})
  const ref=nrRadiatedQuantities(w,{momentumMethod:'quadrature'})
  const fast=nrRadiatedQuantities(w)
  assert.equal(ref.energy,fast.energy)
  assert.equal(ref.angularMomentumZ,fast.angularMomentumZ)
  const maxDiff=Math.max(...ref.linearMomentum.map((v,i)=>Math.abs(v-fast.linearMomentum[i]!)))
  assert.ok(maxDiff < 1e-10*ref.energy)
  const measure=(method:'quadrature'|'multipole')=>{
    const t=performance.now()
    const result=nrRadiatedQuantities(w,{momentumMethod:method})
    const elapsed=performance.now()-t
    assert.deepStrictEqual(result,method==='quadrature'?ref:fast)
    return elapsed
  }
  const a=[],b=[]
  for(let i=0;i<7;i++) {
    if(i%2===0) a.push(measure('quadrature'))
    b.push(measure('multipole'))
    if(i%2) a.push(measure('quadrature'))
  }
  const referenceMs=median(a)!,multipoleMs=median(b)!
  console.log({ellMax,modes:modes.length,referenceMs,multipoleMs,speedup:referenceMs/multipoleMs,maxDiff})
  const windows=Array.from({length:23*23},(_,i)=>[i%23,47-Math.floor(i/23)] as const)
  const direct=(a:number,b:number)=>nrRadiatedQuantities(w,{startM:times[a],endM:times[b]})
  const plan=prepareNrRadiationWindows(w)
  for(const [a,b] of windows) assert.deepStrictEqual(plan(a,b),direct(a,b))
  function batch(fn:typeof direct) {
    let checksum=0
    const t=performance.now()
    for (const [a,b] of windows) checksum+=fn(a,b).linearMomentum[0]
    if(!Number.isFinite(checksum)) throw Error('non-finite recoil')
    return performance.now()-t
  }
  const one=[],hot=[],cold=[]
  for(let i=0;i<5;i++) {
    one.push(batch(direct))
    hot.push(batch(plan))
    const start=performance.now()
    batch(prepareNrRadiationWindows(w))
    cold.push(performance.now()-start)
  }
  const directMs=median(one)!,cachedMs=median(hot)!,totalMs=median(cold)!
  console.log({windows:windows.length,directMs,cachedMs,totalMs,warm:directMs/cachedMs,includingSetup:directMs/totalMs})
  if (process.argv.includes('--full-sphere')) {
    // Time the original integration over the same windows, not an extrapolated product of speedups.
    const sphere=(a:number,b:number)=>nrRadiatedQuantities(w,{startM:times[a],endM:times[b],momentumMethod:'quadrature'})
    const start=performance.now()
    const results=windows.map(([a,b])=>sphere(a,b))
    const sphereMs=performance.now()-start
    const t=performance.now()
    const prepared=prepareNrRadiationWindows(w)
    const current=windows.map(([a,b])=>prepared(a,b))
    const preparedMs=performance.now()-t
    let worst=0
    for (const [i,old] of results.entries()) {
      assert.equal(old.energy,current[i]!.energy)
      assert.equal(old.angularMomentumZ,current[i]!.angularMomentumZ)
      for(let j=0;j<3;j++) worst=Math.max(worst,Math.abs(old.linearMomentum[j]!-current[i]!.linearMomentum[j]!)/old.energy)
    }
    assert.ok(worst<1e-10)
    console.log({ellMax,sphereMs,preparedMs,overall:sphereMs/preparedMs,worst})
  }
}
