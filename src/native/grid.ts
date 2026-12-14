import {batch} from './compute'
import grid from './gridBinary'
import {stepM,type SphereGridGeometry} from '../simulation/sphereGrid'

const run=/* @__PURE__ */ batch(grid)
export function gridKernel(op:number,g:SphereGridGeometry,...arrays:ArrayLike<number>[]) {
  const {width:w,height:h,columns:c,wrap}=g
  const n=w*h
  if (!Number.isInteger(w)||!Number.isInteger(h)||!Number.isInteger(c)||c<1||c>w||h<1||
      arrays.some((a,i)=>a.length!==((op===0&&i===0)||(op===6&&i===2)?1:n))) throw new RangeError('Invalid spherical field')
  const result=run(op,4+h*8+arrays.reduce((s,a)=>s+a.length,0),data=>{
    data.set([w,h,c,+wrap])
    if (op===1||op===2||op===6) for(let y=0;y<h;y++) for(let d=0;d<8;d++) data[4+y*8+d]=stepM(g,y,d)
    let offset=4+h*8
    for(const a of arrays){data.set(a,offset);offset+=a.length}
  })
  if (!result.length) throw Error('Flow directions contain a cycle or invalid receiver')
  return result
}
