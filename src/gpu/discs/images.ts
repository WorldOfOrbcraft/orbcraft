import {checkDiscRelief,type DiscRelief} from './relief'
import {ByteCache} from '../../data/cache'
import {checkSurfaceImage, SURFACE_IMAGE_ANISOTROPY, type SurfaceImageSource} from '../surfaceImage'
import {checkDiscWaterMask, isDiscWaterMask, type DiscWaterMask} from './waterMask'
import {discUnits} from './textureUnits'

type DiscLayer = SurfaceImageSource | DiscRelief | DiscWaterMask
const {image: SLOT, cloud: CLOUD, relief: RELIEF, waterMask: WATER} = discUnits
// sRGB8 colour, linear RG8 slopes or R8 water coverage with all mip levels down to 1 × 1. Count both final rows of a
// 2:1 map and round non-power-of-two dimensions down at every level.
function mipBytes(w:number,h:number,channels:number){
  let bytes=0
  for(;;){
    bytes+=w*h*channels
    if(w===1&&h===1)return bytes
    w=Math.max(1,w>>1);h=Math.max(1,h>>1)
  }
}
export function createDiscImages(gl: WebGL2RenderingContext, maxBytes=256*1024*1024) {
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  // Oblique views at low altitude span many more texels along the line of
  // sight than across it. Avoid using the long footprint on both axes.
  const ext = gl.getExtension?.('EXT_texture_filter_anisotropic')
  const anisotropy = ext ? Math.min(SURFACE_IMAGE_ANISOTROPY, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1
  const ids = new WeakMap<DiscLayer,number>()
  const textures = new ByteCache<{texture:WebGLTexture; bytes:number},number>(
    maxBytes, q => q.bytes, {maxEntries:48, onEvict:q => gl.deleteTexture(q.texture)})
  let next = 0, uploads = 0
  /** `held` are the layers this draw has already bound; a miss never evicts them. */
  function bind(image: DiscLayer, slot: number = SLOT, ...held: (DiscLayer | undefined)[]) {
    const relief = 'slopes' in image, water = isDiscWaterMask(image)
    if(relief)checkDiscRelief(image)
    const [w,h] = relief ? [image.width,image.height] : water ? checkDiscWaterMask(image) : checkSurfaceImage(image as SurfaceImageSource)
    if (w > limit) return false
    let id = ids.get(image)
    if (id === undefined) ids.set(image,id = ++next)
    gl.activeTexture(gl.TEXTURE0+slot)
    const entry = textures.peek(id,{touch:true})
    if (entry) {
      gl.bindTexture(gl.TEXTURE_2D,entry.texture)
      return true
    }
    const bytes=mipBytes(w,h,relief?2:water?1:4)
    // All previously bound layers of this draw are the most recent entries.
    // Before inserting a miss, reserve them once even if two slots share a map.
    let reserved=0
    for(let i=0;i<held.length;i++){
      const layer=held[i]
      if(layer&&layer!==image&&held.indexOf(layer)===i)reserved+=textures.peek(ids.get(layer)??0)?.bytes??0
    }
    if(bytes+reserved>maxBytes)return false
    const texture = gl.createTexture()
    if (!texture) return false
    try {
      gl.bindTexture(gl.TEXTURE_2D,texture)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
      if (ext && anisotropy > 1) gl.texParameterf(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT,anisotropy)
      // Two bytes × an even width is naturally aligned to four bytes.
      if(relief)gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,w,h,0,gl.RG,gl.UNSIGNED_BYTE,image.slopes)
      else if(water){
        // One byte per row element: an odd row length is not four-byte aligned.
        gl.pixelStorei(gl.UNPACK_ALIGNMENT,1)
        try{gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,w,h,0,gl.RED,gl.UNSIGNED_BYTE,image.data)}
        finally{gl.pixelStorei(gl.UNPACK_ALIGNMENT,4)}
        if(gl.getError()===gl.OUT_OF_MEMORY)throw Error('Water mask upload failed')
      }
      else gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,image as SurfaceImageSource)
      gl.generateMipmap(gl.TEXTURE_2D)
      textures.set(id,{texture,bytes})
      uploads++
      return true
    } catch {
      // Cross-origin or closed sources must never leave an older body bound.
      gl.deleteTexture(texture)
      return false
    }
  }
  function release(image: DiscLayer) {
    const id = ids.get(image)
    if (id !== undefined) { textures.delete(id); ids.delete(image) }
  }
  return {bind,release,get uploads(){return uploads},slot:SLOT,cloud:CLOUD,relief:RELIEF,water:WATER,dispose:()=>textures.clear()}
}
