/** Differences from the initial wet/dry state, evaluated only when a renderer
 * needs the result. Unchanged cells retain the original high-resolution coast. */
export interface ShoreChange {
  /** +1 flooded, -1 exposed, 0 unchanged or lacking a source height. */
  readonly cells: Float32Array
  readonly count: number
  /** Monotone, independent of changes to the free surface away from land. */
  readonly revision: number
}

export function createShoreReader(source:ArrayLike<number>,wet:Uint8Array,waves:{wave:number}){
  const initial=wet.slice()
  for(let i=0;i<wet.length;i++)if(!Number.isFinite(source[i]))initial[i]=2
  let checked=waves.wave
  const out={cells:new Float32Array(wet.length),count:0,revision:0}
  return ():ShoreChange=>{
    if(checked===waves.wave)return out
    checked=waves.wave
    let changed=false, count=0
    for(let i=0;i<wet.length;i++){
      const value=initial[i]===2?0:wet[i]-initial[i]
      if(value!==out.cells[i]){changed=true;out.cells[i]=value}
      if(value!==0)count++
    }
    if(changed){out.count=count;out.revision++}
    return out
  }
}
