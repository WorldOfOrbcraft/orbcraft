import * as THREE from 'three'
import {SURFACE_IMAGE_ANISOTROPY, checkSurfaceImage, type SurfaceImageSource} from '../gpu/surfaceImage'
export {SURFACE_IMAGE_ANISOTROPY, checkSurfaceImage, surfaceImageGLSL, surfaceImageSize, type SurfaceImageSource} from '../gpu/surfaceImage'

/**
 * The texture of a surface image. The source is not copied or changed. `flipY` is false for every source, so the
 * first row is texture v = 0 alike for elements, canvases and ImageBitmaps (whose uploads ignore
 * UNPACK_FLIP_Y_WEBGL). sRGB bytes are decoded by the GPU (SRGB8_ALPHA8) before filtering and mipmapping, so
 * filtering happens in the linear working space. Longitude repeats across the antimeridian; latitude clamps.
 */
export function surfaceImageTexture(image: SurfaceImageSource): THREE.Texture {
  checkSurfaceImage(image)
  const texture = new THREE.Texture(image)
  texture.name = 'surfaceImage'
  texture.flipY = false
  texture.premultiplyAlpha = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/**
 * The image slot of a surface material: owns at most one texture, which Three uploads once per renderer
 * (and again only after a lost context is restored). Replacing or clearing disposes the previous texture.
 */
export function createSurfaceImageSlot(uniforms: Record<string, THREE.IUniform>, placeholder: THREE.Texture,
  slot: 'surfaceImage' | 'cloudImage' = 'surfaceImage') {
  const flag=slot==='surfaceImage'?'hasSurfaceImage':'hasCloudImage'
  let texture: THREE.Texture | undefined, prepared = false
  uniforms[slot] = {value: placeholder}
  uniforms[flag] = {value: 0}
  const release = () => {
    texture?.dispose(); texture = undefined; prepared = false
    uniforms[slot].value = placeholder; uniforms[flag].value = 0
  }
  return {
    /** The current source, or null. */
    get image(): SurfaceImageSource | null {return (texture?.image as SurfaceImageSource | undefined) ?? null},
    /** The current texture, or undefined. */
    get texture() {return texture},
    /** Sets, replaces (the same source again does nothing) or clears (null) the image. */
    set(image: SurfaceImageSource | null) {
      if (image && texture?.image === image) return
      if (image) checkSurfaceImage(image)
      release()
      if (!image) return
      texture = surfaceImageTexture(image)
      uniforms[slot].value = texture; uniforms[flag].value = 1
    },
    /** Before a draw: device anisotropy, set once before the first upload. */
    prepare(renderer: THREE.WebGLRenderer) {
      if (!texture || prepared) return
      texture.anisotropy = Math.max(1, Math.min(SURFACE_IMAGE_ANISOTROPY, renderer.capabilities.getMaxAnisotropy()))
      prepared = true
    },
    dispose: release,
  }
}
