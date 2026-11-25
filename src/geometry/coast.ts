// Extracted from homo/shared/coast.ts; provenance in docs/extraction.json.
import type{MultiLineString,Position}from'geojson'
/** Display-only Douglas–Peucker LOD; source coordinates remain unchanged. */
export function simplifyCoast(shape:MultiLineString,tolerance:number,project?:(point:[number,number])=>[number,number]|null):MultiLineString{
 const square=tolerance*tolerance
 return{type:'MultiLineString',coordinates:shape.coordinates.map(line=>{
  if(line.length<=2)return line
  const projected=project?line.map(p=>project([p[0],p[1]])):line
  if(projected.some(p=>!p||!p.every(Number.isFinite)))return line
  const coordinates=projected as Position[]
  if(project&&line[0][0]===line.at(-1)![0]&&line[0][1]===line.at(-1)![1]){let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;for(const p of coordinates){left=Math.min(left,p[0]);right=Math.max(right,p[0]);top=Math.min(top,p[1]);bottom=Math.max(bottom,p[1])}if(right-left<tolerance&&bottom-top<tolerance)return[]}
  const keep=new Uint8Array(line.length);keep[0]=keep[line.length-1]=1;const stack=[0,line.length-1]
  while(stack.length){const end=stack.pop()!,start=stack.pop()!,a=coordinates[start],b=coordinates[end],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;let distance=square,index=-1
   for(let i=start+1;i<end;i++){const p=coordinates[i],t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0,d=(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2;if(d>distance){distance=d;index=i}}
   if(index>=0){keep[index]=1;stack.push(start,index,index,end)}
  }
  return line.filter((_:Position,i:number)=>keep[i])
 }).filter(line=>line.length>1)}
}
