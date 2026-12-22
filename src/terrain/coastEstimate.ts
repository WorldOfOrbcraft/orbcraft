// Extracted from homo/shared/coastEstimate.ts; provenance in docs/extraction.json.
import type{MultiPolygon}from'../core/geojson'
/** Four-connected flood fill over a row-major grid from the seed cells that `open` accepts.
 * `wrapX` joins the first and last column, as on a global longitude grid. Seeds that are
 * not open are skipped. Optional through rejects individual cell edges, leaving the samples intact. */
export function floodFill(width:number,height:number,open:(index:number)=>boolean,seeds:Iterable<number>,options:{wrapX?:boolean;through?:(from:number,to:number)=>boolean}={}){
 if(width<1||height<1||!Number.isInteger(width)||!Number.isInteger(height))throw Error('Invalid flood-fill grid')
 const count=width*height,filled=new Uint8Array(count),queue=new Int32Array(count);let head=0,tail=0
 let source=-1
 const visit=(i:number)=>{if(!filled[i]&&open(i)&&(source<0||!options.through||options.through(source,i))){filled[i]=1;queue[tail++]=i}}
 for(const seed of seeds)if(Number.isInteger(seed)&&seed>=0&&seed<count)visit(seed)
 while(head<tail){const i=queue[head++],x=i%width,y=(i-x)/width;source=i
  if(x>0)visit(i-1);else if(options.wrapX)visit(i+width-1)
  if(x+1<width)visit(i+1);else if(options.wrapX)visit(i-width+1)
  if(y>0)visit(i-width);if(y+1<height)visit(i+width)
 }
 return{filled,cells:tail}
}
export function connectedOcean(elevation:ArrayLike<number>,width:number,height:number,level:number,seeds:number[]){
 if(width<1||height<1||!Number.isInteger(width)||!Number.isInteger(height)||elevation.length!==width*height||!Number.isFinite(level)||!seeds.length)throw Error('Invalid estimate grid or level')
 for(let i=0;i<elevation.length;i++)if(!Number.isFinite(elevation[i]))throw Error('Unknown terrain cannot be filled as ocean')
 for(const seed of seeds)if(!Number.isInteger(seed)||seed<0||seed>=elevation.length||elevation[seed]>level)throw Error('Ocean seed must be inside submerged terrain')
 const{filled,cells}=floodFill(width,height,i=>elevation[i]<=level,seeds)
 return{ocean:filled,cells}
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
