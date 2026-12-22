import {prepareGas} from '../../src/agent/gas'
import type {PreparedScene} from '../../src/agent/contracts'
import {deepStrictEqual} from 'node:assert'

for (const profile of ['realtime','offline']) {
  const scene={profile,preset:'ringed',params:{seed:42}}
  const run=(reuse:boolean)=>{
    let last:PreparedScene | undefined
    const start=performance.now()
    const values=[]
    for(let i=0;i<16;i++){
      last=prepareGas({...scene,longitude:i*20},reuse?last:undefined)
      values.push(last.probe([i*20-160,i*7-50]))
    }
    return {ms:performance.now()-start,values}
  }
  run(true)
  const fresh=run(false), shared=run(true)
  deepStrictEqual(shared.values,fresh.values)
  console.log({profile,probes:16,coldMs:fresh.ms,reuseMs:shared.ms,speedup:fresh.ms/shared.ms})
}
