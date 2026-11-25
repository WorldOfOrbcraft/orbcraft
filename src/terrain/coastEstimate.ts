// Extracted from homo/shared/coastEstimate.ts; provenance in docs/extraction.json.
import type{MultiPolygon}from'geojson'
export function connectedOcean(elevation:ArrayLike<number>,width:number,height:number,level:number,seeds:number[]){
 if(width<1||height<1||!Number.isInteger(width)||!Number.isInteger(height)||elevation.length!==width*height||!Number.isFinite(level)||!seeds.length)throw Error('Invalid estimate grid or level')
 for(let i=0;i<elevation.length;i++)if(!Number.isFinite(elevation[i]))throw Error('Unknown terrain cannot be filled as ocean')
 const ocean=new Uint8Array(elevation.length),queue=new Int32Array(elevation.length);let head=0,tail=0
 for(const seed of seeds){if(!Number.isInteger(seed)||seed<0||seed>=ocean.length||elevation[seed]>level)throw Error('Ocean seed must be inside submerged terrain');if(!ocean[seed]){ocean[seed]=1;queue[tail++]=seed}}
 while(head<tail){const i=queue[head++],x=i%width,y=Math.floor(i/width)
  const visit=(j:number)=>{if(!ocean[j]&&elevation[j]<=level){ocean[j]=1;queue[tail++]=j}}
  if(x>0)visit(i-1);if(x+1<width)visit(i+1);if(y>0)visit(i-width);if(y+1<height)visit(i+width)
 }
 return{ocean,cells:tail}
}
// Row-run polygons cover the difference of two nested marine masks. These
// are water-level sensitivity scenarios, not a probability/confidence field.
export function waterLevelBand(low:Uint8Array,high:Uint8Array,width:number,height:number,bbox:[number,number,number,number]):MultiPolygon{
 if(low.length!==width*height||high.length!==low.length)throw Error('Invalid sensitivity masks')
 const coordinates:MultiPolygon['coordinates']=[],dx=(bbox[2]-bbox[0])/width,dy=(bbox[3]-bbox[1])/height
 const rounded=(v:number)=>Number(v.toFixed(8))
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const index=y*width+x;if(low[index]&&!high[index])throw Error('Marine masks are not nested')
  if(!high[index]||low[index])continue
  const start=x;while(x+1<width&&high[y*width+x+1]&&!low[y*width+x+1])x++
  const west=rounded(bbox[0]+start*dx),east=rounded(bbox[0]+(x+1)*dx),north=rounded(bbox[3]-y*dy),south=rounded(bbox[3]-(y+1)*dy)
  // Clockwise exteriors for d3's spherical small-polygon convention.
  coordinates.push([[[west,south],[west,north],[east,north],[east,south],[west,south]]])
 }
 return{type:'MultiPolygon',coordinates}
}
