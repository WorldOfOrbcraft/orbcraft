import {ringWidth, type RingProfile} from '../ringProfile'
import type {DiscProgram} from './programs'
import {discUnits} from './textureUnits'

/** Slot 6 follows the optional surface image. Reuse one tiny texture across
 * profiles, so editing a distribution never leaves old images resident. */
export function createRingBands(gl:WebGL2RenderingContext) {
  const limit=gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  const texture=gl.createTexture()
  let last:RingProfile|undefined
  const active=new WeakSet<WebGLProgram>()
  function bind(compiled:DiscProgram,profile?:RingProfile) {
    const {program,uniforms}=compiled
    if(!uniforms.ocRingRange)return
    if(profile&&texture&&profile.rgba.length<=4*limit) {
      gl.activeTexture(gl.TEXTURE0+discUnits.rings)
      gl.bindTexture(gl.TEXTURE_2D,texture)
      if(last!==profile) {
        const n=ringWidth(profile)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,n,1,0,gl.RGBA,gl.UNSIGNED_BYTE,profile.rgba)
        gl.generateMipmap(gl.TEXTURE_2D)
        last=profile
      }
      gl.uniform1i(uniforms.ocRingBands,discUnits.rings)
      gl.uniform3f(uniforms.ocRingRange,profile.inner,profile.outer,profile.maxDepth)
      active.add(program)
    }else if(active.delete(program)) gl.uniform3f(uniforms.ocRingRange,0,0,0)
  }
  return {bind,dispose(){gl.deleteTexture(texture);last=undefined}}
}
