import {psi4ToStrain,type RetardedPsi4,type WaveTransform} from '../src/physics/relativity/waveObservables'
const n=Number(process.argv[2] ?? 2048)
if (!Number.isSafeInteger(n) || n < 4) throw new RangeError('Expected a record length >= 4')
const series:RetardedPsi4={quantity:'curvature',radius:100,
  times:Float64Array.from({length:n},(_,i)=>i/16),
  modes:[{ell:2,m:2,re:Float64Array.from({length:n},(_,i)=>Math.cos(i*0.23)),
    im:Float64Array.from({length:n},(_,i)=>Math.sin(i*0.19))}]}
function run(method:WaveTransform) {
  const first=psi4ToStrain(series,0.4,method).modes[0]!
  const times=[]
  for(let j=0;j<7;j++) {
    const t=performance.now()
    const result=psi4ToStrain(series,0.4,method).modes[0]!
    times.push(performance.now()-t)
    if(result.re[0]!==first.re[0]) throw new Error('Inconsistent integration')
  }
  return {medianMs:times.sort((a,b)=>a-b)[3]!,first}
}
const direct=run('direct'),fft=run('auto')
let maxAbs=0
for(const key of ['re','im'] as const) for(let i=0;i<n;i++)
  maxAbs=Math.max(maxAbs,Math.abs(direct.first[key][i]!-fft.first[key][i]!))
if(!(maxAbs<1e-11)) throw new Error('FFT parity failed')
console.log({n,directMs:direct.medianMs,fftMs:fft.medianMs,speedup:direct.medianMs/fft.medianMs,maxAbs})
