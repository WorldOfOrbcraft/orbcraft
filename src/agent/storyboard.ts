import {png} from '../production/png'
import {createRenderer, render} from '../production/render'
import type {Production} from '../production/scene'
import {cameraOf, frameCount, shotAt} from '../production/timeline'
import {AgentFault} from './contracts'

function validateFrame(frame: number, count: number) {
  if (!Number.isInteger(frame) || frame < 0 || frame >= count)
    throw new AgentFault('invalid_input', 'Frame must be an integer from 0 to ' + (count - 1))
}

function sampleFrames(count: number) {
  const samples = Math.min(count, 6)
  return Array.from({length: samples}, (_, index) =>
    Math.round(index * (count - 1) / Math.max(1, samples - 1)))
}

export function shotSummary(scene: Production, frame?: number): Record<string, unknown> {
  const {settings, plugins} = scene
  const {fps, width, height} = settings
  const frames = frameCount(settings)
  if (frame !== undefined) validateFrame(frame, frames)
  const samples = (frame === undefined ? sampleFrames(frames) : [frame]).map(index => ({
    frame: index,
    timeSeconds: index / fps,
    ...shotAt(settings, index, plugins),
  }))
  return {fps, frames, seconds: frames / fps, width, height, camera: cameraOf(settings), samples}
}

function fit(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / width, maxHeight / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function storyboard(scene: Production): Uint8Array {
  const frames = sampleFrames(frameCount(scene.settings))
  const gap = 4
  // Try each column count and use the layout with the largest tile.
  const layouts = frames.map((_, index) => {
    const columns = index + 1
    const rows = Math.ceil(frames.length / columns)
    const tile = fit(scene.settings.width, scene.settings.height,
      Math.floor((600 - (columns - 1) * gap) / columns),
      Math.floor((520 - (rows - 1) * gap) / rows))
    return {columns, rows, tile}
  })
  const {columns, rows, tile} = layouts.reduce((best, layout) =>
    layout.tile.width * layout.tile.height > best.tile.width * best.tile.height ? layout : best)
  const width = columns * (tile.width + gap) - gap
  const height = rows * (tile.height + gap) - gap
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let offset = 0; offset < pixels.length; offset += 4) {
    pixels[offset] = 20
    pixels[offset + 1] = 22
    pixels[offset + 2] = 26
    pixels[offset + 3] = 255
  }

  const renderer = createRenderer(scene, tile.width, tile.height)
  const stride = tile.width * 4
  const image = new Uint8ClampedArray(stride * tile.height)
  for (const [index, frame] of frames.entries()) {
    renderer.renderInto(image, frame)
    const x = (index % columns) * (tile.width + gap)
    const y = Math.floor(index / columns) * (tile.height + gap)
    for (let row = 0; row < tile.height; row++)
      pixels.set(image.subarray(row * stride, (row + 1) * stride), ((y + row) * width + x) * 4)
  }
  return png(width, height, pixels)
}

export function framePreview(scene: Production, frame: number): Uint8Array {
  validateFrame(frame, frameCount(scene.settings))
  const {width, height} = fit(scene.settings.width, scene.settings.height, 256, 256)
  return png(width, height, render(scene, frame, width, height))
}
