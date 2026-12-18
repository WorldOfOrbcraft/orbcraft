import type {ReliefSvgInput} from '../production/reliefSvg'
import type {EarthRaster} from './atlas'
import {centreIndices,fitCells,pickCells} from '../terrain/cellWindow'

export interface AtlasExport {
  kind:'svg'
  input:ReliefSvgInput
  title:string
  credit:string
  basis:string
}

/** Bound contour work at the interactive entry. Above the budget each output cell takes the source cell at its centre
 * (`./terrain/cell-window`): the output still tiles the raster's full bounds and no sill is averaged away.
 * Direct reliefSvg callers can use the complete model and their own memory budget. */
export function exportRequest(r:EarthRaster,title:string,credit:string,basis:string):AtlasExport {
  const {width,height}=fitCells(r.width,r.height,1_150_000)
  const whole=width===r.width&&height===r.height
  const columns=centreIndices(0,r.width,width),rows=centreIndices(0,r.height,height)
  const sample=(plane:ArrayLike<number>)=>whole?plane:pickCells(plane,r.width,columns,rows)
  const note=whole?'':' → '+width+' × '+height+' (source cell at each output cell centre)'
  return {kind:'svg',title,credit,basis:basis+' · '+r.width+' × '+r.height+note,
    input:{width,height,bounds:r.bounds,heights:sample(r.heights),water:sample(r.water),
      exposed:r.exposed&&sample(r.exposed),ice:r.ice&&sample(r.ice),noData:-32768}}
}

export async function atlasSvg({input,title,credit,basis}:AtlasExport) {
  const {reliefSvg}=await import('../production/reliefSvg')
  const {bytes,details}=reliefSvg(input,{title,credit,basis,width:2400,maxBytes:12*1024*1024,
    levels:[-7500,-5000,-3500,-2500,-1750,-1000,-500,-200,-50,0,100,250,500,1000,1500,2200,3000,4500,6500]})
  if(details.overBudget)throw RangeError('SVG > 12 MiB')
  return bytes
}
