import {useEffect, useRef, useState} from 'react'
import {prepare, frameCount, inspect, type Recipe} from '../src/production'
import {playback, exportAsset, studioFormats, type StudioFormat} from './production-export'
import type {WorldProject} from '../src/editor'

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),30000)
}
export function ProductionPanel({project,seaLevelM,exaggeration}: {project: WorldProject; seaLevelM: number; exaggeration: number}) {
  const [open,setOpen] = useState(false), [palette,setPalette] = useState<Recipe['palette']>('archipelago')
  const [size,setSize] = useState(1280), [seconds,setSeconds] = useState(8), [transparent,setTransparent] = useState(false)
  const [turns,setTurns] = useState(1), [position,setPosition] = useState(0)
  const [segments,setSegments] = useState(256)
  const [status,setStatus] = useState(''), [busy,setBusy] = useState(false)
  const [software,setSoftware] = useState(false), [backend,setBackend] = useState('')
  const player = useRef<ReturnType<typeof playback> | null>(null)
  const preview = useRef<HTMLDivElement>(null), controller = useRef<AbortController | null>(null)
  const {terrain,planet,camera} = project
  const {latitude,longitude} = camera
  useEffect(() => () => controller.current?.abort(),[])
  const [surface,setSurface] = useState<ReturnType<typeof prepare>>()
  useEffect(() => {
    if (!open) {setSurface(undefined); return}
    const timer = setTimeout(() => {
      try {
        setSurface(prepare({segments: Math.min(160,segments),radiusM: planet.radiusM,seaLevelM,exaggeration,palette},terrain))
      } catch (e) {setSurface(undefined); setStatus(String(e))}
    },100)
    return () => clearTimeout(timer)
  },[open,terrain,planet.radiusM,seaLevelM,exaggeration,palette,segments])
  useEffect(() => {
    if (!surface || !preview.current) return
    const active = playback(surface,512,288,software)
    player.current = active
    setBackend(active.backend)
    active.canvas.setAttribute('aria-label','资产预览')
    active.canvas.style.cssText = 'display:block;width:100%;border-radius:6px'
    const lost = () => setSoftware(true)
    active.canvas.addEventListener('webglcontextlost',lost)
    preview.current.replaceChildren(active.canvas)
    return () => {
      active.canvas.removeEventListener('webglcontextlost',lost)
      active.dispose()
      active.canvas.remove()
      player.current = null
    }
  },[surface,software])
  useEffect(() => {
    if (!surface || !player.current) return
    const settings: Recipe = {...surface.settings,seconds,latitude,longitude,turns,background:transparent ? 'transparent' : 'space'}
    const frame = Math.round(position/100*(frameCount(settings)-1))
    player.current.draw(frame,settings)
  },[surface,software,seconds,latitude,longitude,turns,position,transparent])
  const save = async (kind: StudioFormat) => {
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    try {
      const scene = prepare({segments,turns,width: size,height: size*9/16,seconds,radiusM: planet.radiusM,latitude,longitude,seaLevelM,exaggeration,palette,
        background: transparent ? 'transparent' : 'space'},terrain)
      const stats = inspect(scene)
      if (!stats.valid) throw Error('网格未通过检查')
      const frame = Math.round(position/100*(frameCount(scene.settings)-1))
      const blob = await exportAsset(scene,kind,frame,abort.signal,p => setStatus('录制中 '+p+'% · 请保持前台'),software)
      if (!abort.signal.aborted) {
        download(blob,planet.id+(kind === 'quad' || kind === 'albedo' ? '-'+kind+'.png' : '.'+kind))
        setStatus(stats.faces+' 个三角面 · '+stats.missingSamples+' 个缺测点')
      }
    } catch (e) {if (!abort.signal.aborted) setStatus(String(e))}
    finally {setBusy(false); controller.current = null}
  }
  const canRecord = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm') && !!HTMLCanvasElement.prototype.captureStream
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>资产输出 · 图片 / 视频 / 3D</summary>
    <div ref={preview} style={{width:'100%',aspectRatio:'16/9',borderRadius:6,background:'#263648'}}/>
    <p className="note">静帧位置用于 PNG 和 WebP。视频从头录制。使用当前地形和海平面，缺测处标灰，不含矢量和注记。</p>
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0}}>
      <label><input type="checkbox" checked={software} onChange={e => setSoftware(e.target.checked)}/>强制软件渲染 · {backend}</label>
      <label>材质<select value={palette} onChange={e => setPalette(e.target.value as Recipe['palette'])}><option value="archipelago">群岛</option><option value="ice">冰川</option><option value="basalt">熔岩</option></select></label>
      <label>画幅<select value={size} onChange={e => setSize(+e.target.value)}>{[640,1280,1920].map(w => <option key={w} value={w}>{w} × {w*9/16}</option>)}</select></label>
      <label><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)}/>透明背景（PNG / WebP）</label>
      <label>转台时长 · {seconds} 秒<input type="range" min="2" max="30" value={seconds} onChange={e => setSeconds(+e.target.value)}/></label>
      <label>网格细分<select value={segments} onChange={e => setSegments(+e.target.value)}>{[128,256,384,512].map(n => <option key={n} value={n}>{n} · {n*(n-2)} 面</option>)}</select></label>
      <label>镜头方向<select value={turns} onChange={e => setTurns(+e.target.value)}><option value="1">向东一圈</option><option value="-1">向西一圈</option><option value="2">向东两圈</option></select></label>
      <label>静帧位置 · {position}%<input type="range" min="0" max="100" value={position} onChange={e => setPosition(+e.target.value)}/></label>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',columnGap:8}}>
        {(Object.keys(studioFormats) as StudioFormat[]).map(kind =>
          <button key={kind} disabled={kind === 'webm' && !canRecord} onClick={() => save(kind)}>{studioFormats[kind]}</button>)}
      </div>
    </fieldset>
    {!canRecord && <p>此浏览器不支持 WebM，请用命令行导出 MP4。</p>}
    {busy && <button onClick={() => {controller.current?.abort(); setStatus('已取消')}}>取消</button>}
    <output aria-live="polite">{status}</output>
  </details>
}
