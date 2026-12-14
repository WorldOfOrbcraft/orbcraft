// Extracted from homo/shared/terrainDetail.ts; provenance in docs/extraction.json.
import type{Bounds}from'../core/types'
import{bilinearAt}from'./grid'
import{detailIcePalette,detailLandPalette,detailOceanPalette,packElevationPalette,writeShadedElevationColor,type ElevationPalette}from'./palette'
import{DETAIL_HILLSHADE,hillshadeShade,type HillshadeStyle}from'./hillshade'
/** A global, seam-wrapped field (bounds −180…180, −90…90) sampled with latitude
 * clamped to the poles and no no-data value; NaN propagates. The interpolation is
 * `bilinearAt`, the same kernel as `sampleElevation` (which handles any bounds and no-data). */
export function sampleTerrain(field:Float32Array,width:number,height:number,lon:number,lat:number,offset=0){
 const x=((lon+180)%360+360)%360/360*(width-1),y=Math.max(0,Math.min(height-1,(90-lat)/180*(height-1)))
 return bilinearAt(field,width,x,y,undefined,offset)
}
// Keep the fine modern bed and add only the model's relative bed change, then its ice.
export function fusedHeight(modernBed:number,surface:number,ice:number,baseSurface:number,baseIce:number,waterOffset=0){return modernBed+(surface-ice)-(baseSurface-baseIce)+Math.max(0,ice)-waterOffset}
export interface DetailPixelsOptions{
 /** Planet radius in metres (default 6 378 137, Earth's equatorial radius; pass it explicitly). */
 radiusM?:number
 hillshade?:HillshadeStyle
 /** By elevation (land), elevation below sea level (open ocean) and ice thickness. */
 palettes?:{land?:ElevationPalette;ocean?:ElevationPalette;ice?:ElevationPalette}
 /** Colour of land below sea level that is not connected to the open ocean. */
 basin?:readonly[number,number,number]
}
const DEFAULT_RADIUS_M=6378137
export function detailPixels(elevations:Float32Array,ice:Float32Array,width:number,height:number,bounds:Bounds,boundary:Uint8Array,options:DetailPixelsOptions={}){
 const radiusM=options.radiusM??DEFAULT_RADIUS_M,style=options.hillshade??DETAIL_HILLSHADE
 if(!(radiusM>0))throw RangeError('detailPixels needs a positive radiusM')
 const land=packElevationPalette(options.palettes?.land??detailLandPalette),sea=packElevationPalette(options.palettes?.ocean??detailOceanPalette),frozen=packElevationPalette(options.palettes?.ice??detailIcePalette),basin=options.basin??[91,105,104]
 const count=width*height,ocean=new Uint8Array(count),queue=new Int32Array(count);let head=0,tail=0
 const seed=(i:number)=>{if(!ocean[i]&&boundary[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 for(let x=0;x<width;x++){seed(x);seed((height-1)*width+x)}for(let y=1;y<height-1;y++){seed(y*width);seed(y*width+width-1)}
 const visit=(i:number)=>{if(!ocean[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 while(head<tail){const i=queue[head++],x=i%width,y=Math.floor(i/width);if(x)visit(i-1);if(x<width-1)visit(i+1);if(y)visit(i-width);if(y<height-1)visit(i+width)}
 const[le,ln,lu]=style.light,[lo,hi]=style.clamp
 const metres=radiusM*Math.PI/180,pixels=new Uint8Array(count*4),dy=(bounds[3]-bounds[1])*metres/height
 for(let y=0;y<height;y++){
  const lat=bounds[3]-(y+.5)/height*(bounds[3]-bounds[1]),dx=(bounds[2]-bounds[0])*metres*Math.max(.02,Math.cos(lat*Math.PI/180))/width
  const up=Math.max(0,y-1),down=Math.min(height-1,y+1),runY=(down-up)*dy
  for(let x=0;x<width;x++){
   const i=y*width+x,h=elevations[i],j=i*4;if(!Number.isFinite(h))continue
   // Central differences; one-sided on the image border.
   let slopeEast=0
   if(x&&x<width-1)slopeEast=(elevations[i+1]-elevations[i-1])/(2*dx)
   else if(width>1)slopeEast=x?(h-elevations[i-1])/dx:(elevations[i+1]-h)/dx
   const slopeNorth=runY?(elevations[up*width+x]-elevations[down*width+x])/runY:0
   const shade=hillshadeShade(slopeEast,slopeNorth,le,ln,lu,lo,hi)
   if(ice[i]>=1)writeShadedElevationColor(frozen,ice[i],shade,pixels,j)
   else if(ocean[i])writeShadedElevationColor(sea,h,shade,pixels,j)
   else if(h<0){pixels[j]=Math.max(0,Math.min(255,basin[0]*shade));pixels[j+1]=Math.max(0,Math.min(255,basin[1]*shade));pixels[j+2]=Math.max(0,Math.min(255,basin[2]*shade));pixels[j+3]=255}
   else writeShadedElevationColor(land,h,shade,pixels,j)
  }
 }
 return{pixels,width,height,oceanCells:tail}
}
