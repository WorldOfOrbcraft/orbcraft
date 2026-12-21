import type {Production} from './scene'
import {frameCount} from './timeline'

/** Both backends hand us a borrowed RGBA8 frame. Consume it before requesting the next. */
export async function writeAnimation(format:'gif'|'apng',path:string,width:number,height:number,
  fps:number,frames:number,render:(frame:number)=>Uint8Array,dirty?:()=>import('./apng').Rectangle|undefined) {
  if (format==='gif') await (await import('./gif')).writeGif(path,width,height,fps,frames,render)
  else await (await import('./apng')).writeApng(path,width,height,fps,frames,render,dirty)
  return {encoder:format,backend:'builtin',width,height,fps,frames,duration:frames/fps,renderWorkers:0}
}

export async function writePlanetAnimation(scene:Production,format:'gif'|'apng',path:string) {
  const {width,height,fps}=scene.settings
  const {createRenderer}=await import('./render')
  const renderer=createRenderer(scene)
  return writeAnimation(format,path,width,height,fps,frameCount(scene.settings),i=>{
    const frame=renderer.render(i)
    return new Uint8Array(frame.buffer,frame.byteOffset,frame.byteLength)
  })
}
