import type {AgentData, ExportOptions} from './contracts'
import {position} from './systemMotion'
import type {SystemScene} from './systemTypes'

const lightAxis = 1 / Math.sqrt(3)

function createSystemRenderer(scene: SystemScene) {
  const {width, height, span} = scene
  const metresPerPixel = span / height
  const background = Number.parseInt(scene.background.slice(1), 16)
  const bodies = scene.bodies.map(body => ({...body, rgb: Number.parseInt(body.color.slice(1), 16)}))
  const pixels = new Uint8Array(width * height * 4)
  const packed = new Uint32Array(pixels.buffer)
  const depth = new Float64Array(width * height)
  pixels.set([background >> 16, background >> 8 & 255, background & 255, 255])
  const clear = packed[0]

  function render(time: number) {
    packed.fill(clear)
    depth.fill(-Infinity)
    for (const body of bodies) {
      // Evaluate the surface at pixel centres. +Z faces the camera, and +Y points up.
      const [x,y,centerZ]=position(body,time)
      const centerX = width / 2 - 0.5 + x / metresPerPixel
      const centerY = height / 2 - 0.5 - y / metresPerPixel
      const radius = body.radius / metresPerPixel
      if (centerX + radius < 0 || centerX - radius > width - 1) continue
      const firstRow = Math.max(0, Math.ceil(centerY - radius))
      const lastRow = Math.min(height - 1, Math.floor(centerY + radius))
      const red = body.rgb >> 16, green = body.rgb >> 8 & 255, blue = body.rgb & 255
      for (let row = firstRow; row <= lastRow; row++) {
        const ny = (centerY - row) / radius
        const rowRadiusSquared = 1 - ny * ny
        const rowRadius = radius * Math.sqrt(rowRadiusSquared)
        const firstColumn = Math.max(0, Math.ceil(centerX - rowRadius))
        const lastColumn = Math.min(width - 1, Math.floor(centerX + rowRadius))
        for (let column = firstColumn, pixel = row * width + firstColumn; column <= lastColumn; column++, pixel++) {
          const nx = (column - centerX) / radius
          const nz = Math.sqrt(Math.max(0, rowRadiusSquared - nx * nx))
          const z = centerZ + body.radius * nz
          if (z <= depth[pixel]) continue
          depth[pixel] = z
          // Ambient plus diffuse light from above and to the left of the camera.
          const lit = 0.22 + 0.78 * Math.max(0, (-nx + ny + nz) * lightAxis)
          const offset = pixel * 4
          pixels[offset] = Math.round(red * lit)
          pixels[offset + 1] = Math.round(green * lit)
          pixels[offset + 2] = Math.round(blue * lit)
        }
      }
    }
    return pixels
  }

  return {pixels, render}
}

export function systemPixels(scene: SystemScene, time: number): Uint8Array {
  return createSystemRenderer(scene).render(time)
}

export async function writeSystemVideo(scene: SystemScene, format: import('./systemVideo').SystemVideoFormat, path: string,
  options: ExportOptions = {}): Promise<AgentData> {
  const {encodeSystemVideo} = await import('./systemVideo')
  return encodeSystemVideo(scene, format, path, options, () => createSystemRenderer(scene))
}
