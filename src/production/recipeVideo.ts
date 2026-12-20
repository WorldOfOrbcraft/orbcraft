import {createRenderer} from './render'
import type {Production} from './scene'
import {frameCount} from './timeline'
import {encodeVideo, type EncodedVideo, type EncodeOptions} from './webcodecs'

/**
 * Encode a production clip in the browser with WebCodecs: the same deterministic CPU raster frames the headless
 * pipeline renders (camera rig, path or turntable), drawn into a 2D canvas and handed to a VideoEncoder. H.264 goes to
 * MP4, VP9 or AV1 to WebM. Pixels match `renderFrames` exactly; the encoded bytes depend on the browser's encoder.
 */
export interface RecipeVideoOptions extends Pick<EncodeOptions, 'codecs' | 'bitrate' | 'keyInterval' | 'hardware' | 'signal' | 'progress'> {
  /** A canvas of the recipe's size to draw into; default a new OffscreenCanvas. */
  canvas?: HTMLCanvasElement | OffscreenCanvas
}

export async function encodeRecipeVideo(scene: Production, options: RecipeVideoOptions = {}): Promise<EncodedVideo> {
  const {width, height, fps} = scene.settings
  const canvas = options.canvas ?? new OffscreenCanvas(width, height)
  if (canvas.width !== width || canvas.height !== height) throw RangeError('Canvas size differs from the recipe')
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!context) throw Error('A 2D canvas context is required')
  const renderer = createRenderer(scene)
  const image = context.createImageData(width, height)
  const {canvas: _, ...encode} = options
  return encodeVideo({canvas, draw(frame) {
    renderer.renderInto(image.data, frame)
    context.putImageData(image, 0, 0)
  }}, {...encode, width, height, fps, frames: frameCount(scene.settings)})
}
