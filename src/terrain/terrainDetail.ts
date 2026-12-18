// Extracted from homo/shared/terrainDetail.ts; provenance in docs/extraction.json.
import type{Bounds}from'../core/types'
import{floodFill}from'./coastEstimate'
import{bilinearAt}from'./grid'
import{detailIcePalette,detailLandPalette,detailOceanPalette,packElevationPalette,writeShadedElevationColor,type ElevationPalette}from'./palette'
import{DETAIL_HILLSHADE,hillshadeGridInto,type HillshadeStyle}from'./hillshade'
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
 const seeds:number[]=[]
 const seed=(i:number)=>{if(boundary[i])seeds.push(i)}
 for(let x=0;x<width;x++){seed(x);seed((height-1)*width+x)}
 for(let y=1;y<height-1;y++){seed(y*width);seed(y*width+width-1)}
 const {filled:ocean,cells}=floodFill(width,height,i=>elevations[i]<0&&ice[i]<1,seeds)
 const pixels=shadeTerrainCells(elevations,ice,width,height,bounds,ocean,options)
 return{pixels,width,height,oceanCells:cells}
}

/** Shared cell-centred relief for a local window or a whole, seam-wrapped planet.
 * Negative land outside the supplied sea mask stays distinct from open water. */
export function shadeTerrainCells(elevations:Float32Array,ice:Float32Array|undefined,width:number,height:number,bounds:Bounds,ocean:Uint8Array,options:DetailPixelsOptions={},wrap=false,exaggeration=1){
 const count=width*height
 if(elevations.length!==count||ocean.length!==count||(ice&&ice.length!==count))throw RangeError('Invalid terrain cell count')
 const radiusM=options.radiusM??DEFAULT_RADIUS_M,style=options.hillshade??DETAIL_HILLSHADE
 if(!(radiusM>0))throw RangeError('Terrain shading needs a positive radiusM')
 const land=packElevationPalette(options.palettes?.land??detailLandPalette),sea=packElevationPalette(options.palettes?.ocean??detailOceanPalette),frozen=packElevationPalette(options.palettes?.ice??detailIcePalette),basin=options.basin??[91,105,104]
 // Float64 preserves the original window colour quantisation.
 const shades=new Float64Array(count),pixels=new Uint8Array(count*4)
 hillshadeGridInto(elevations,width,height,bounds,undefined,radiusM,{style,exaggeration,cell:true,wrap,minCos:.02},shades)
 for(let i=0;i<count;i++){
  const h=elevations[i],j=i*4,shade=shades[i];if(!Number.isFinite(h))continue
  if(ice&&ice[i]>=1)writeShadedElevationColor(frozen,ice[i],shade,pixels,j)
  else if(ocean[i])writeShadedElevationColor(sea,h,shade,pixels,j)
  else if(h<0){pixels[j]=Math.max(0,Math.min(255,basin[0]*shade));pixels[j+1]=Math.max(0,Math.min(255,basin[1]*shade));pixels[j+2]=Math.max(0,Math.min(255,basin[2]*shade));pixels[j+3]=255}
  else writeShadedElevationColor(land,h,shade,pixels,j)
 }
 return pixels
}
