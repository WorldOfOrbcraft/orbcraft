import {RAD, wrapLongitude} from '../core/angles'
import {resolveQuality, type QualityOptions} from '../core/quality'
import type {Camera, Planet} from '../core/types'
import {drawPlanetCanvas} from '../gpu/discs/canvas'
import {createDiscRelief} from '../gpu/discs/relief'
import type {PlanetDisc} from '../gpu/planetDiscs'
import {paint} from '../production/plugins'
import {valueNoiseTerrain} from '../terrain/valueNoise'
import type {ExternalBackend} from './backend'

function makeSurface(document: Document, seed: number, segments: number, radiusM: number) {
  const {width: stride, values} = valueNoiseTerrain({seed, segments})
  const width = segments, height = width / 2
  const samples = new Float32Array(width * height)
  const texture = document.createElement('canvas')
  texture.width = width
  texture.height = height
  const context = texture.getContext('2d')
  if (!context) throw Error('Native procedural rendering requires Canvas 2D')
  const image = context.createImageData(width, height)
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength)
  // Terrain includes the seam and both poles. Colour and relief share the same cell-centred resampling.
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const node = row * stride + col, cell = row * width + col
      samples[cell] = (values[node] + values[node + 1] + values[node + stride] + values[node + stride + 1]) / 4
      paint(rgba, cell * 4, 'archipelago', samples[cell])
      rgba[cell * 4 + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
  return {surfaceImage: texture, relief: createDiscRelief({width, height, samples, radiusM, waterLevelM: 0, backend: 'ts'})}
}

function checkCamera(view: Camera) {
  if (![view.longitude, view.latitude, view.zoom].every(Number.isFinite)) throw RangeError('Invalid procedural camera')
  return {...view}
}

/** Mount an illustrative rocky planet with a seeded terrain, static lighting and a perspective camera.
 * The independent Canvas 2D backend uses no optional npm peers. Visible vector layers belong on a host overlay.
 * The seed is interpreted as an unsigned 32-bit integer. `sphereSegments` controls the surface resolution
 * and `interactivePixels` controls the raster budget.
 */
export async function mountNativeProcedural(container: HTMLElement, planet: Planet, view: Camera, seed = 42, quality?: QualityOptions): Promise<ExternalBackend> {
  if (!Number.isSafeInteger(seed)) throw RangeError('Procedural seed must be a safe integer')
  const terrainSeed = seed >>> 0
  let camera = checkCamera(view)
  const settings = resolveQuality(quality)
  const document = container.ownerDocument
  const window = document.defaultView
  if (!window) throw Error('Native procedural rendering requires a browser window')

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  const context = canvas.getContext('2d')
  if (!context) throw Error('Native procedural rendering requires Canvas 2D')
  const surface = makeSurface(document, terrainSeed, Math.ceil(settings.sphereSegments / 2) * 2, planet.radiusM)
  const disc: PlanetDisc = {
    x: 0, y: 0, radius: 1, angle: 0, seed: terrainSeed, biome: 'forest',
    color: '#5b875f', accent: '#377b97', shadow: '#081a34', atmosphere: .3,
    ...surface, opaqueSurface: true, requireSurfaceImage: true,
  }
  let alive = true, frame: number | undefined

  const draw = () => {
    frame = undefined
    if (!alive || document.hidden) return
    const ratio = Math.min(window.devicePixelRatio, settings.pixelRatio)
    const width = Math.round(container.clientWidth * ratio), height = Math.round(container.clientHeight * ratio)
    if (!width || !height) return
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    context.clearRect(0, 0, width, height)

    // Match the original mount's 36 degree field of view and orbit distance in body radii.
    const focal = height / (2 * Math.tan(18 * RAD))
    const distance = Math.max(1.000001, Math.min(1e6, 1 + 4 / 2 ** (camera.zoom - 1)))
    disc.x = width / 2
    disc.y = height / 2
    disc.radius = focal / Math.sqrt(distance * distance - 1)
    disc.angle = wrapLongitude(camera.longitude) * RAD
    disc.pitch = camera.latitude * RAD
    disc.lens = {x: disc.x, y: disc.y, focal, center: [0, 0, -distance], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}
    drawPlanetCanvas(context, disc, {samples: settings.interactivePixels ** 2})
    canvas.dataset.ready = 'true'
  }

  const invalidate = () => {
    if (alive && !document.hidden && frame === undefined) frame = window.requestAnimationFrame(draw)
  }

  const observer = new window.ResizeObserver(invalidate)
  container.appendChild(canvas)
  observer.observe(container)
  document.addEventListener('visibilitychange', invalidate)
  invalidate()

  return {
    setCamera(next) {
      camera = checkCamera(next)
      invalidate()
    },
    setVectors(layers) {
      if (layers.some(layer => layer.visible && layer.features.length)) throw Error('Native procedural rendering requires a host overlay for vectors')
    },
    dispose() {
      if (!alive) return
      alive = false
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', invalidate)
      disc.surfaceImage = undefined
      disc.relief = undefined
      canvas.remove()
      canvas.width = canvas.height = 0
    },
  }
}
