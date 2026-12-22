import type {AgentData, ExportOptions} from './contracts'
import {activeAt,position} from './systemMotion'
import type {SystemScene} from './systemTypes'

const lightAxis = 1 / Math.sqrt(3)

export function createSystemRenderer(scene: SystemScene) {
  const {width, height, span} = scene
  const metresPerPixel = span / height
  const background = Number.parseInt(scene.background.slice(1), 16)
  const bodies = scene.bodies.map(body => ({...body, rgb: Number.parseInt(body.color.slice(1), 16)}))
  const pixels = new Uint8Array(width * height * 4)
  const packed = new Uint32Array(pixels.buffer)
  const depth = new Float64Array(width * height)
  pixels.set([background >> 16, background >> 8 & 255, background & 255, 255])
  const clear = packed[0]

  // A frame is borrowed until the next render. Recompute all intersecting bodies in
  // original order over both the old and new silhouettes, including newly exposed pixels.
  const moving=bodies.filter(b=>b.track || b.vx || b.vy || b.vz || b.startS || b.endS)
  let region:import('../production/apng').Rectangle|undefined
  let previous={left:0,right:width-1,top:0,bottom:height-1}
  function render(time: number) {
    const next={left:width,right:-1,top:height,bottom:-1}
    for (const body of moving) {
      if (!activeAt(body,time)) continue
      const [x,y]=position(body,time)
      const cx=width/2-.5+x/metresPerPixel, cy=height/2-.5-y/metresPerPixel
      const radius=body.radius/metresPerPixel
      const x0=Math.ceil(cx-radius), x1=Math.floor(cx+radius)
      const y0=Math.ceil(cy-radius), y1=Math.floor(cy+radius)
      if (x0>=width || y0>=height || x1<0 || y1<0) continue
      next.left=Math.min(next.left,x0)
      next.right=Math.max(next.right,x1)
      next.top=Math.min(next.top,y0)
      next.bottom=Math.max(next.bottom,y1)
    }
    const left=Math.max(0,Math.min(previous.left,next.left))
    const right=Math.min(width-1,Math.max(previous.right,next.right))
    const top=Math.max(0,Math.min(previous.top,next.top))
    const bottom=Math.min(height-1,Math.max(previous.bottom,next.bottom))
    previous=next
    if (left>right || top>bottom) { region=undefined; return pixels }
    region={x:left,y:top,width:right-left+1,height:bottom-top+1}
    if (left===0 && right===width-1) {
      packed.fill(clear,top*width,(bottom+1)*width)
      depth.fill(-Infinity,top*width,(bottom+1)*width)
    } else for (let y=top; y<=bottom; y++) {
      packed.fill(clear,y*width+left,y*width+right+1)
      depth.fill(-Infinity,y*width+left,y*width+right+1)
    }
    for (const body of bodies) {
      if (!activeAt(body,time)) continue
      // Evaluate the surface at pixel centres. +Z faces the camera, and +Y points up.
      const [x,y,centerZ]=position(body,time)
      const centerX = width / 2 - 0.5 + x / metresPerPixel
      const centerY = height / 2 - 0.5 - y / metresPerPixel
      const radius = body.radius / metresPerPixel
      if (centerX + radius < left || centerX - radius > right) continue
      const firstRow = Math.max(top, Math.ceil(centerY - radius))
      const lastRow = Math.min(bottom, Math.floor(centerY + radius))
      const red = body.rgb >> 16, green = body.rgb >> 8 & 255, blue = body.rgb & 255
      for (let row = firstRow; row <= lastRow; row++) {
        const ny = (centerY - row) / radius
        const rowRadiusSquared = 1 - ny * ny
        const rowRadius = radius * Math.sqrt(rowRadiusSquared)
        const firstColumn = Math.max(left, Math.ceil(centerX - rowRadius))
        const lastColumn = Math.min(right, Math.floor(centerX + rowRadius))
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

  return {pixels, render, dirty:()=>region}
}

export function systemPixels(scene: SystemScene, time: number): Uint8Array<ArrayBuffer> {
  return createSystemRenderer(scene).render(time)
}

export async function writeSystemVideo(scene: SystemScene, format: import('./systemVideo').SystemVideoFormat, path: string,
  options: ExportOptions = {}): Promise<AgentData> {
  const {encodeSystemVideo} = await import('./systemVideo')
  return encodeSystemVideo(scene, format, path, options, () => createSystemRenderer(scene))
}
