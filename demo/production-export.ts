import {createGpuRenderer} from '../src/production/gpu'
import {albedo, createRenderer, frameCount, glb, obj, quad, render, stl, type Production} from '../src/production'

function draw(canvas: HTMLCanvasElement, pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(pixels,width,height),0,0)
}
function picture(scene: Production, kind: 'png' | 'webp' | 'quad' | 'albedo', frame: number) {
  const {width,height} = scene.settings, canvas = document.createElement('canvas')
  if (kind === 'albedo') {
    const map = albedo(scene)
    draw(canvas,map.pixels,map.width,map.height)
  } else if (kind === 'quad') draw(canvas,quad(scene),768,768)
  else draw(canvas,render(scene,frame),width,height)
  const type = kind === 'webp' ? 'image/webp' : 'image/png'
  return new Promise<Blob>((resolve,reject) => canvas.toBlob(blob => blob?.type === type ? resolve(blob) : reject(Error('无法编码 '+type)),type,.96))
}

export function playback(scene: Production, width: number, height: number, software: boolean) {
  const makeCanvas = () => Object.assign(document.createElement('canvas'),{width,height})
  const canvas = makeCanvas()
  if (!software) {
    try {
      const gpu = createGpuRenderer(canvas,scene)
      if (gpu) return {canvas,backend:'WebGL2',...gpu}
    } catch (e) {console.warn('WebGL2 unavailable, switching to WASM',e)}
  }
  // A canvas that created a WebGL context cannot switch to 2D.
  const target = software ? canvas : makeCanvas()
  const settings = {...scene.settings}
  const renderer = createRenderer({...scene,settings},width,height)
  const pixels = new Uint8ClampedArray(width*height*4)
  return {canvas:target,backend:'Rust/WASM',dispose() {},draw(frame = 0, camera = scene.settings) {
    Object.assign(settings,camera)
    renderer.renderInto(pixels,frame)
    draw(target,pixels,width,height)
  }}
}

async function record(scene: Production, signal: AbortSignal, progress: (value: number) => void, software: boolean) {
  const {width,height,fps} = scene.settings
  const player = playback(scene,width,height,software)
  const canvas = player.canvas
  const stream = canvas.captureStream(fps)
  try {
    const recorder = new MediaRecorder(stream,{mimeType: 'video/webm',videoBitsPerSecond: 8_000_000})
    const chunks: Blob[] = []
    const done = new Promise<Blob>((resolve,reject) => {
      recorder.ondataavailable = e => {if (e.data.size) chunks.push(e.data)}
      recorder.onstop = () => chunks.length ? resolve(new Blob(chunks,{type: 'video/webm'})) : reject(Error('视频为空'))
      recorder.onerror = () => reject(Error('无法编码 WebM'))
    })
    const total = frameCount(scene.settings)
    recorder.start()
    const start = performance.now()
    let failure: unknown
    let last = -1
    const tick = () => {
      if (recorder.state !== 'recording') return
      const frame = Math.floor((performance.now()-start)*fps/1000)
      if (signal.aborted || frame >= total) {recorder.stop(); return}
      if (frame !== last) {
        try {player.draw(frame)}
        catch (error) {
          recorder.stop()
          failure = error
          return
        }
        progress(Math.floor(frame/total*100))
        last = frame
      }
      requestAnimationFrame(tick)
    }
    signal.addEventListener('abort',() => {if (recorder.state === 'recording') recorder.stop()},{once: true})
    tick()
    const blob = await done
    if (failure) throw failure
    return blob
  } finally {player.dispose(); stream.getTracks().forEach(track => track.stop())}
}

export const studioFormats = {
  png: '图片 PNG', quad: '四视图 PNG', webp: '图片 WebP', albedo: '底色贴图',
  glb: '模型 GLB', obj: '网格 OBJ', stl: '实体 STL', webm: '转台 WebM',
}
export type StudioFormat = keyof typeof studioFormats

export async function exportAsset(scene: Production, kind: StudioFormat, frame: number, signal: AbortSignal, progress: (p: number) => void, software: boolean) {
  switch (kind) {
    case 'glb': return new Blob([glb(scene)],{type:'model/gltf-binary'})
    case 'stl': return new Blob([stl(scene)],{type:'model/stl'})
    case 'obj': return new Blob([obj(scene)],{type:'model/obj'})
    case 'webm': return record(scene,signal,progress,software)
    default: return picture(scene,kind,frame)
  }
}
