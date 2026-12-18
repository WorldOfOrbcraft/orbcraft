// Extracted from homo/shared/rasterCoast.ts; provenance in docs/extraction.json.
// Trace categorical land cell edges, retaining the original raster cell grid.
// No artificial lines are generated on the outer coverage boundary.
export function rasterCoast(values:ArrayLike<number>,width:number,height:number,bbox:[number,number,number,number],missing?: number){
 if(width<1||height<1||values.length!==width*height)throw Error('Invalid coastline raster')
 const stride=width+1,adjacent=new Map<number,number[]>()
 const edge=(a:number,b:number)=>{const first=adjacent.get(a);if(first)first.push(b);else adjacent.set(a,[b]);const second=adjacent.get(b);if(second)second.push(a);else adjacent.set(b,[a])}
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const cell=y*width+x
  if(values[cell]===missing)continue
  const land=values[cell]===0
  if(x+1<width&&values[cell+1]!==missing&&land!==(values[cell+1]===0))edge(y*stride+x+1,(y+1)*stride+x+1)
  if(y+1<height&&values[cell+width]!==missing&&land!==(values[cell+width]===0))edge((y+1)*stride+x,(y+1)*stride+x+1)
 }
 const lines:number[][][]=[],dx=(bbox[2]-bbox[0])/width,dy=(bbox[3]-bbox[1])/height
 const coord=(n:number)=>[Number((bbox[0]+n%stride*dx).toFixed(7)),Number((bbox[3]-Math.floor(n/stride)*dy).toFixed(7))]
 function trace(start:number){
  const nodes=[start];let previous=-1,current=start
  while(true){const neighbours=adjacent.get(current),next=neighbours?.find(n=>n!==previous)??neighbours?.[0];if(next===undefined)break
   neighbours!.splice(neighbours!.indexOf(next),1);const reverse=adjacent.get(next)!;reverse.splice(reverse.indexOf(current),1)
   nodes.push(next);previous=current;current=next
   // Stop at ambiguous diagonal contacts rather than joining unrelated coasts.
   if(current===start||reverse.length!==1)break
  }
  if(nodes.length<2)return
  const keep=[nodes[0]]
  for(let i=1;i<nodes.length-1;i++){const before=nodes[i]-nodes[i-1],after=nodes[i+1]-nodes[i];if(before!==after)keep.push(nodes[i])}
  keep.push(nodes.at(-1)!);lines.push(keep.map(coord))
 }
 for(const[node,neighbours]of adjacent)if(neighbours.length!==2)while(neighbours.length)trace(node)
 for(const[node,neighbours]of adjacent)while(neighbours.length)trace(node)
 return{type:'MultiLineString' as const,coordinates:lines}
}
