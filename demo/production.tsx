import {useEffect, useRef, useState} from 'react'
import {prepare, render, quad, frameCount, glb, inspect, type Production, type Recipe} from '../src/production'
import type {WorldProject} from '../src/editor'

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),30000)
}
function draw(canvas: HTMLCanvasElement, pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(pixels,width,height),0,0)
}
function png(scene: Production, sheet: boolean) {
  const {width,height} = scene.settings, canvas = document.createElement('canvas')
  if (sheet) draw(canvas,quad(scene),768,768)
  else draw(canvas,render(scene),width,height)
  return new Promise<Blob>((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('无法编码 PNG'))))
}

async function record(scene: Production, signal: AbortSignal, progress: (value: number) => void) {
  const canvas = document.createElement('canvas'), {width,height,fps} = scene.settings
  draw(canvas,render(scene),width,height)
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
    let last = -1
    const tick = () => {
      if (recorder.state !== 'recording') return
      const frame = Math.floor((performance.now()-start)*fps/1000)
      if (signal.aborted || frame >= total) {recorder.stop(); return}
      if (frame !== last) {
        draw(canvas,render(scene,frame),width,height)
        progress(Math.floor(frame/total*100))
        last = frame
      }
      requestAnimationFrame(tick)
    }
    signal.addEventListener('abort',() => {if (recorder.state === 'recording') recorder.stop()},{once: true})
    tick()
    return await done
  } finally {stream.getTracks().forEach(track => track.stop())}
}

export function ProductionPanel({project,seaLevelM,exaggeration}: {project: WorldProject; seaLevelM: number; exaggeration: number}) {
  const [open,setOpen] = useState(false), [palette,setPalette] = useState<Recipe['palette']>('archipelago')
  const [size,setSize] = useState(1280), [seconds,setSeconds] = useState(8), [transparent,setTransparent] = useState(false)
  const [status,setStatus] = useState(''), [busy,setBusy] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null), controller = useRef<AbortController | null>(null)
  const {terrain,planet,camera} = project
  const {latitude,longitude} = camera
  useEffect(() => () => controller.current?.abort(),[])
  useEffect(() => {
    if (!open || busy) return
    const timer = setTimeout(() => {
      try {
        const scene = prepare({segments: 160,radiusM: planet.radiusM,latitude,longitude,seaLevelM,exaggeration,palette,background: transparent ? 'transparent' : 'space'},terrain)
        if (preview.current) draw(preview.current,render(scene,0,512,288),512,288)
      } catch (e) {setStatus(String(e))}
    },120)
    return () => clearTimeout(timer)
  },[open,busy,terrain,planet.radiusM,latitude,longitude,seaLevelM,exaggeration,palette,transparent])
  const save = async (kind: 'png' | 'quad' | 'glb' | 'webm') => {
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    try {
      const scene = prepare({width: size,height: size*9/16,seconds,radiusM: planet.radiusM,latitude,longitude,seaLevelM,exaggeration,palette,
        background: transparent ? 'transparent' : 'space'},terrain)
      const stats = inspect(scene)
      if (!stats.valid) throw Error('网格未通过检查')
      const blob = kind === 'glb' ? new Blob([glb(scene)],{type: 'model/gltf-binary'})
        : kind === 'webm' ? await record(scene,abort.signal,p => setStatus('录制中 '+p+'% · 请保持前台')) : await png(scene,kind === 'quad')
      if (!abort.signal.aborted) {
        download(blob,planet.id+(kind === 'quad' ? '-quad.png' : '.'+kind))
        setStatus(stats.faces+' 个三角面 · '+stats.missingSamples+' 个缺测点')
      }
    } catch (e) {if (!abort.signal.aborted) setStatus(String(e))}
    finally {setBusy(false); controller.current = null}
  }
  const canRecord = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm') && !!HTMLCanvasElement.prototype.captureStream
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>资产输出 · 图片 / 视频 / 3D</summary>
    <canvas ref={preview} aria-label="资产预览" style={{width:'100%',aspectRatio:'16/9',borderRadius:6,background:'#263648'}}/>
    <p className="note">使用当前地形、海平面和视点，独立配色。缺测处标灰，不含矢量和注记。</p>
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0}}>
      <label>材质<select value={palette} onChange={e => setPalette(e.target.value as Recipe['palette'])}><option value="archipelago">群岛</option><option value="ice">冰川</option><option value="basalt">熔岩</option></select></label>
      <label>画幅<select value={size} onChange={e => setSize(+e.target.value)}>{[640,1280,1920].map(w => <option key={w} value={w}>{w} × {w*9/16}</option>)}</select></label>
      <label><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)}/>透明背景（PNG）</label>
      <label>转台时长 · {seconds} 秒<input type="range" min="2" max="30" value={seconds} onChange={e => setSeconds(+e.target.value)}/></label>
      <div className="actions"><button onClick={() => save('png')}>图片 PNG</button><button onClick={() => save('quad')}>四视图 PNG</button></div>
      <div className="actions"><button onClick={() => save('glb')}>模型 GLB</button><button disabled={!canRecord} onClick={() => save('webm')}>转台 WebM</button></div>
    </fieldset>
    {!canRecord && <p>此浏览器不支持 WebM，请用命令行导出 MP4。</p>}
    {busy && <button onClick={() => {controller.current?.abort(); setStatus('已取消')}}>取消</button>}
    <output aria-live="polite">{status}</output>
  </details>
}
