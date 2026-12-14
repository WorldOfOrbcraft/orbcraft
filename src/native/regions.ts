import {batch} from './compute'
import binary from './regionsBinary'
export const regionKernel=/* @__PURE__ */ batch(binary)

/** Pack all arcs together so a time slice never calls WASM per vertex. */
export function arcKernel(arcs:readonly Float64Array[],scale=0,exact=false){
  const count=arcs.reduce((n,a)=>n+a.length,0)
  return regionKernel(scale?1:0,2+count+arcs.length,data=>{
    data.set([scale,+exact])
    let at=2
    for(const arc of arcs){
      data[at++]=arc.length>>1
      data.set(arc,at)
      at+=arc.length
    }
  })
}
