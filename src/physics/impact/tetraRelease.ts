import {inspectTetra,releaseTetraFaces,type TetraState} from './tetra'
import type {SolidLaw} from './solidPath'

/** Release failed interfaces and retain the original node identity across calls. */
export function releaseFailedFaces(state:TetraState,laws:readonly SolidLaw[],source:readonly number[]):{state:TetraState;source:readonly number[];released:number}{
  if(source.length!==state.nodes.length||source.some(i=>!Number.isSafeInteger(i)||i<0))throw RangeError('Invalid source mapping')
  // Check all faces, including when no cell has failed, so nonmanifold input
  // cannot bypass the topology validation in releaseTetraFaces.
  const faces=new Map<string,{cell:number;nodes:number[];paired:boolean}>()
  const candidates:{a:number;b:number;nodes:number[]}[]=[]
  state.elements.forEach((cell,id)=>{
    for(const opposite of cell.nodes){
      const nodes=cell.nodes.filter(n=>n!==opposite).sort((a,b)=>a-b)
      const key=nodes.join(','),other=faces.get(key)
      if(!other){faces.set(key,{cell:id,nodes,paired:false});continue}
      if(other.paired)throw RangeError('Nonmanifold tetrahedral face')
      other.paired=true
      if(cell.point.pores.failed||state.elements[other.cell].point.pores.failed)
        candidates.push({a:other.cell,b:id,nodes})
    }
  })
  if(!candidates.length){
    inspectTetra(state,laws)
    return {state,source,released:0}
  }
  const result=releaseTetraFaces(state,laws)
  const released=candidates.filter(({a,b,nodes})=>nodes.some(node=>{
    const ai=state.elements[a].nodes.indexOf(node),bi=state.elements[b].nodes.indexOf(node)
    return result.state.elements[a].nodes[ai]!==result.state.elements[b].nodes[bi]
  })).length
  return {state:result.state,source:result.source.map(i=>source[i]),released}
}
