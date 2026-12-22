import {png} from '../production/png'


/** One frame or a 2x2 sheet. Cap the whole image, preserving the tile aspect ratio. */
export function contactSheet(scene:{width:number;height:number}, frames:number[], preview:boolean,
  render:(frame:number,width:number,height:number)=>Uint8Array) {
  if (frames.length!==1 && frames.length!==4) throw RangeError('Expected one or four frames')
  const grid = frames.length===1 ? 1 : 2
  const scale = Math.min(1,(preview ? 512 : 4096)/(grid*Math.max(scene.width,scene.height)))
  const width = Math.max(1,Math.round(scene.width*scale)), height = Math.max(1,Math.round(scene.height*scale))
  if (grid===1) {
    const rgba=render(frames[0]!,width,height)
    const pixels=new Uint8ClampedArray(rgba.buffer,rgba.byteOffset,rgba.byteLength)
    return {width,height,pixels,bytes:png(width,height,pixels)}
  }
  const pixels = new Uint8ClampedArray(grid*grid*width*height*4)
  frames.forEach((frame,i)=>{
    const rgba=render(frame,width,height)
    const offset=(Math.floor(i/grid)*grid*height+i%grid)*width*4
    for (let y=0;y<height;y++) pixels.set(rgba.subarray(y*width*4,(y+1)*width*4),offset+y*grid*width*4)
  })
  return {width:grid*width,height:grid*height,pixels,bytes:png(grid*width,grid*height,pixels)}
}
