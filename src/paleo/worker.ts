import {atlasSvg,type AtlasExport} from './export'
import {serveWorkerRpc} from '../render/workerRpc'
import {createEarthPainter,type EarthRequest,type EarthRaster} from './atlas'

/** Call once from the host's same-origin worker entry. No handlers at import time. */
export function serveEarthAtlas() {
  const painter=createEarthPainter()
  const stop=serveWorkerRpc<EarthRequest|AtlasExport,EarthRaster|string>(async(request,{signal})=>
    request.kind==='svg'?atlasSvg(request):painter.paint(request,signal),{
    transfer(data,request){
      if(request.kind==='svg')return []
      const result=data as EarthRaster
      // The regional painter retains heights and zone IDs. Never detach those arrays.
      const buffers:Transferable[]=[result.pixels.buffer,result.water.buffer]
      if(request.kind==='epoch')buffers.push(result.heights.buffer)
      if(result.ice)buffers.push(result.ice.buffer)
      if(result.exposed)buffers.push(result.exposed.buffer)
      return buffers
    },
  })
  return ()=>{stop();painter.dispose()}
}
