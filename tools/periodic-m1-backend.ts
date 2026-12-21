import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {endianness,tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {evolvePeriodicM1,validatePeriodicM1,type PeriodicM1Batch} from '../src/physics/relativity/periodicM1'

export type PeriodicBackend='ts'|'rust'|'cuda'

/** Explicit offline backend selection. No subprocess dependency in the browser library. */
export function runPeriodicBackend(backend:PeriodicBackend,input:Float64Array,batch:PeriodicM1Batch) {
  if (backend==='ts') return evolvePeriodicM1(input,batch)
  if (backend!=='rust' && backend!=='cuda') throw new RangeError('Unknown M1 backend')
  validatePeriodicM1(input,batch)
  if (endianness()!=='LE') throw new Error('Native binary transport requires little endian')
  const binary=resolve(import.meta.dirname,'..',backend==='rust'
    ? 'native/radiation-rust/target/release/m1-rust' : 'native/radiation-cuda/m1-cuda')
  const dir=mkdtempSync(join(tmpdir(),'orbcraft-m1-'))
  try {
    const src=join(dir,'input.bin'), dst=join(dir,'output.bin')
    writeFileSync(src,new Uint8Array(input.buffer,input.byteOffset,input.byteLength))
    execFileSync(binary+(process.platform==='win32'?'.exe':''),[
      src,dst,...[...batch.cells,...batch.spacing,batch.dt,batch.steps].map(String),
    ],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    const bytes=readFileSync(dst)
    if(bytes.byteLength!==input.byteLength) throw new Error('Incomplete M1 result')
    const result=new Float64Array(input.length)
    new Uint8Array(result.buffer).set(bytes)
    validatePeriodicM1(result,batch)
    return result
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
}
