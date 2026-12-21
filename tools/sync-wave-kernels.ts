// Keep separate typed-array call sites for JIT specialization when both modes
// run in one process. Only the update equations are shared, never the native ABI.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

const root=resolve(import.meta.dir,'../src/simulation')
const block=/^  \/\/ <wave-kernel>\n[\s\S]*?^  \/\/ <\/wave-kernel>$/gm
function read(name:string){
  const path=resolve(root,name+'.ts')
  const text=readFileSync(path,'utf8').replaceAll('\r\n','\n')
  const matches=text.match(block)
  if(matches?.length!==1)throw Error('Expected one wave kernel in '+name)
  return {path,text,kernel:matches[0]!}
}

for(const [source,target] of [['planetForces/fluid','shallowWaterPrecise'],['planetForces/seismic','seismicPrecise']] as const){
  const input=read(source),output=read(target)
  const kernel=input.kernel.replace('  // <wave-kernel>',
    '  // <wave-kernel>\n  // Generated from '+source+'.ts by tools/sync-wave-kernels.ts')
    .replaceAll('bed: Float32Array','bed: ArrayLike<number>')
    .replaceAll('forcing: FluidForcing','forcing: PreciseFluidForcing')
    .replace('    speed = Math.sqrt(G * hmax)','    const speed = Math.sqrt(G * hmax)')
  if(output.kernel===kernel)continue
  if(process.argv.includes('--write'))writeFileSync(output.path,output.text.replace(block,()=>kernel))
  else throw Error(target+' differs from '+source+'. Run rtk bun tools/sync-wave-kernels.ts --write')
}
