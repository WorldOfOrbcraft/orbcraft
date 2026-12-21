import {strict as assert} from 'node:assert'
import {median} from '../src/perf/stats'
import {prepareWaveObserver, synthesizeWave} from '../src/physics/relativity/waveObservables'

const basis: {ell:number,m:number}[] = []
for (let ell=2;ell<=20;ell++) for(let m=-ell;m<=ell;m++) basis.push({ell,m})
const theta=1.1, phi=0.7
const t0=performance.now()
const observer=prepareWaveObserver(basis,theta,phi)
const setupMs=performance.now()-t0
for(const n of [1,64,2048]) {
  const frames=Array.from({length:n===1?256:n===64?32:4},(_,k)=>{
    const times=Float64Array.from({length:n},(_,i)=>k*n+i)
    const modes=basis.map(({ell,m})=>({ell,m,re:times.map(t=>Math.sin(.03*t+m)),im:times.map(t=>Math.cos(.01*t+ell))}))
    return {quantity:'strain' as const,times,modes,
      re:Float64Array.from(modes,mode=>mode.re[0]!),im:Float64Array.from(modes,mode=>mode.im[0]!)}
  })
  for(const f of frames) {
    const result=synthesizeWave(f,theta,phi)
    assert.deepStrictEqual(observer.project(f),result)
    assert.deepStrictEqual(observer.sample(f.re,f.im),{plus:result.plus[0],cross:result.cross[0]})
  }
  const measure=(prepared:boolean)=>{
    const start=performance.now()
    let sum=0
    for(const frame of frames) {
      if(prepared && n===1) sum+=observer.sample(frame.re,frame.im).plus
      else sum+=(prepared?observer.project(frame):synthesizeWave(frame,theta,phi)).plus[0]!
    }
    if(!Number.isFinite(sum)) throw Error('invalid projection')
    return performance.now()-start
  }
  const base=[],fast=[]
  for(let j=0;j<7;j++) {
    if(j%2===0) base.push(measure(false))
    fast.push(measure(true))
    if(j%2) base.push(measure(false))
  }
  const baselineMs=median(base)!,preparedMs=median(fast)!
  console.log({n,frames:frames.length,setupMs,baselineMs,preparedMs,speedup:baselineMs/preparedMs})
}
