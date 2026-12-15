import {StrictMode, useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {PlanetCanvas} from '../src/react'
import {ThreeCanvas} from '../src/three'
import {resolveQuality, type QualityOptions, type QualityPreset, type LonLat, type MapSelection, type ProjectionId, type SurfaceLayer} from '../src/index'
import {projectionCatalog, registerExtendedProjections} from '../src/projections'
import {EditHistory, decodeProject, encodeProject, draftFeature, TerrainStroke, replayStroke, type WorldProject} from '../src/editor'
import {worldPacks} from './world-packs'
import {stellarisClasses, stellarisSurfaceLayer} from './stellaris-worlds'
import {generateTerrain} from '../src/terrain/procedural'
import {runSimulation, type KinematicPlate, type PlateDriftResult} from '../src/simulation'
import './style.css'
import './studio.css'
import {ProductionPanel} from './production'
registerExtendedProjections()
const projections = projectionCatalog.map(d => d.id)
type Tool = 'navigate' | 'point' | 'line' | 'polygon' | 'raise' | 'lower' | 'flatten'
const referencePlates: readonly KinematicPlate[] = [
  {id: 'western', center: [-110, 20], pole: [-65, 71], degreesPerMyr: -.42},
  {id: 'central', center: [0, 35], pole: [125, 62], degreesPerMyr: .32},
  {id: 'eastern', center: [120, 25], pole: [-148, 65], degreesPerMyr: -.28},
  {id: 'southern', center: [20, -70], pole: [48, -65], degreesPerMyr: .24},
]
const stellarisTerrainIds = new Map(stellarisClasses.filter(entry => entry.recipe.kind === 'terrain').map(entry => [`stellaris-${entry.id}`, entry.id]))
function Studio() {
  const initial = useMemo(() => worldPacks[0].create(), []), history = useRef(new EditHistory(initial)), stroke = useRef<TerrainStroke | null>(null)
  const [project, setProject] = useState(initial), [backend, setBackend] = useState('three'), [projection, setProjection] = useState<ProjectionId>('equal-earth')
  const [tool, setTool] = useState<Tool>('navigate'), [draft, setDraft] = useState<LonLat[]>([]), [label, setLabel] = useState('新地点')
  const [selection, setSelection] = useState<MapSelection | null>(null), [seaLevel, setSeaLevel] = useState(0), [exaggeration, setExaggeration] = useState(3)
  const [brushRadius, setBrushRadius] = useState(500), [strength, setStrength] = useState(500), [seed, setSeed] = useState(42), [lod, setLod] = useState<'sphere' | 'quadtree'>('sphere')
  const [scalar, setScalar] = useState(false), [classes, setClasses] = useState(false), [time, setTime] = useState(0), [drift, setDrift] = useState(false)
  const [preview, setPreview] = useState<{source: Pick<WorldProject, 'terrain' | 'layers'>; time: number; result: PlateDriftResult} | null>(null)
  const [driftError, setDriftError] = useState('')
  const [quality, setQuality] = useState<QualityOptions>({preset: 'balanced'}), effectiveQuality = useMemo(() => resolveQuality(quality), [quality])
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null), activeJob = useRef<AbortController | null>(null)
  const currentProject = useRef(project); currentProject.current = project
  const commit = (next: WorldProject) => {history.current.current = currentProject.current; history.current.commit(next); currentProject.current = next; setProject(next)}
  const terrainStyle = useMemo(() => ({seaLevelM: seaLevel, exaggeration, hillshade: true}), [seaLevel, exaggeration])
  const previewTime = drift ? time : 0
  const sourceTerrain = project.terrain, sourceLayers = project.layers
  useEffect(() => {
    setDriftError('')
    if (!previewTime) {setPreview(null); return}
    const controller = new AbortController()
    // Coalesce rapid slider inputs before copying the source grid to the worker.
    const timer = setTimeout(async () => {
      try {
        const result = await runSimulation({kind: 'plate-drift', grid: sourceTerrain, layers: sourceLayers, model: referencePlates, timeMyr: previewTime}, controller.signal)
        if (!controller.signal.aborted) setPreview({source: {terrain: sourceTerrain, layers: sourceLayers}, time: previewTime, result})
      } catch (error) {
        if (!controller.signal.aborted) setDriftError(String(error))
      }
    }, 60)
    return () => {clearTimeout(timer); controller.abort()}
  }, [sourceTerrain, sourceLayers, previewTime])
  const activePreview = previewTime && preview?.source.terrain === sourceTerrain && preview.source.layers === sourceLayers ? preview : null
  const {terrain, layers: vectors} = activePreview?.result ?? project
  const climateTime = drift ? activePreview?.time ?? 0 : time
  const climateEnabled = scalar || classes
  const climate = useMemo(() => {
    if (!climateEnabled) return null
    const [, south, , north] = terrain.bounds
    const low = new Float32Array(terrain.values.length), high = new Float32Array(low.length)
    for (let y = 0; y < terrain.height; y++) {
      const lat = (north - y / (terrain.height - 1) * (north - south)) * Math.PI / 180
      const mean = 30 * Math.cos(lat), variation = 8 * Math.sin(lat)
      for (let x = 0; x < terrain.width; x++) {
        const i = y * terrain.width + x, height = terrain.values[i]
        const base = height === terrain.noData ? NaN : mean - Math.max(0, height) * .0065
        low[i] = base - variation; high[i] = base + variation
      }
    }
    const {bounds, height, width} = terrain
    return {low: {bounds, height, width, values: low}, high: {bounds, height, width, values: high}}
  }, [terrain, climateEnabled])
  const climateMix = (1 + Math.sin(climateTime * Math.PI / 50)) / 2
  const surfaceLayers = useMemo(() => {
    const result: SurfaceLayer[] = []
    const classId = stellarisTerrainIds.get(project.planet.id)
    if (classId) result.push(stellarisSurfaceLayer(classId, terrain))
    if (!climate) return result
    if (scalar) result.push({id: 'climate', kind: 'scalar', grid: climate.low, blend: {grid: climate.high, mix: climateMix}, domain: [-30, 40], palette: ['#285eae', '#66b6ad', '#e8bf6b', '#b94535'], opacity: .65})
    if (classes) {
      const values = Float32Array.from(climate.low.values, (low, i) => {
        const value = low + (climate.high.values[i] - low) * climateMix
        return !Number.isFinite(value) ? NaN : terrain.values[i] < seaLevel ? 0 : value < 0 ? 1 : value > 25 ? 3 : 2
      })
      result.push({id: 'biomes', kind: 'classes', grid: {...climate.low, values}, colors: {0: '#1b526b', 1: '#dce8ec', 2: '#5e9c63', 3: '#d1ac64'}, opacity: .5})
    }
    return result
  }, [scalar, classes, climate, climateMix, terrain, project.planet.id, seaLevel])
  const drawing = useMemo(() => !previewTime && draft.length ? [...vectors, {id: 'draft', visible: true, features: [draftFeature('draft', draft.length === 1 ? 'point' : 'line', draft, '草稿')]}] : vectors, [vectors, draft, previewTime])
  function select(next: MapSelection | null, position: LonLat) {
    setSelection(next)
    if (previewTime) return
    if (tool === 'point') {
      const layer = {id: 'authored', visible: true, features: [draftFeature(crypto.randomUUID(), 'point', [position], label)]}
      const existing = project.layers.find(item => item.id === 'authored')
      commit({...project, layers: existing ? project.layers.map(item => item.id === 'authored' ? {...item, features: [...item.features, ...layer.features]} : item) : [...project.layers, layer]})
      setMessage('已添加地点')
    } else if (tool === 'line' || tool === 'polygon') setDraft(points => [...points, position])
  }
  function finish() {
    try {const feature = draftFeature(crypto.randomUUID(), tool === 'polygon' ? 'polygon' : 'line', draft, label); const existing = project.layers.find(layer => layer.id === 'authored'); commit({...project, layers: existing ? project.layers.map(layer => layer.id === 'authored' ? {...layer, features: [...layer.features, feature]} : layer) : [...project.layers, {id: 'authored', visible: true, features: [feature]}]}); setDraft([]); setMessage('几何已保存')}
    catch (error) {setMessage(String(error))}
  }
  const brush = tool === 'raise' || tool === 'lower' || tool === 'flatten'
  function edit(position: LonLat, phase: 'start' | 'move' | 'end') {
    const current = currentProject.current
    if (phase === 'start' && !stroke.current) stroke.current = new TerrainStroke(current.terrain)
    const active = stroke.current
    if (!active) return
    if (phase === 'end') {
      const runs = active.finish()
      stroke.current = null
      if (runs.length) {
        const next = {...current}
        history.current.commit(next, {
          apply: p => ({...p, terrain: replayStroke(p.terrain, runs, 'before')}),
          reverse: p => ({...p, terrain: replayStroke(p.terrain, runs, 'after')}),
        })
        currentProject.current = next
        setProject(next)
      }
      return
    }
    const terrain = active.paint(current.planet, position, {
      mode: tool as 'raise' | 'lower' | 'flatten', radiusM: brushRadius * 1000, strengthM: strength, targetM: seaLevel,
    })
    if (terrain !== current.terrain) {
      const next = {...current, terrain}
      currentProject.current = next
      setProject(next)
    }
  }
  function restore(next: WorldProject) {
    activeJob.current?.abort(); stroke.current = null; history.current = new EditHistory(next); setProject(next); setDraft([]); setSelection(null)
    const s = next.settings
    if (s) {setBackend(s.backend); setProjection(s.projection); setLod(s.lod); setSeaLevel(s.seaLevelM); setExaggeration(s.exaggeration); setSeed(s.seed); setScalar(s.scalar); setClasses(s.classes); setTime(s.timeMyr); setDrift(s.drift)}
    setQuality(s?.quality ?? {preset: 'balanced'})
  }
  function loadPack(id: string) {activeJob.current?.abort(); const pack = worldPacks.find(item => item.id === id)!; const next = pack.create(); stroke.current = null; history.current = new EditHistory(next); setProject(next); setTime(0); setDraft([]); setSelection(null); setMessage(pack.description)}
  async function smooth() {
    activeJob.current?.abort(); const controller = activeJob.current = new AbortController(); setBusy(true)
    const source = project.terrain
    try {const terrain = await runSimulation({kind: 'diffusion', grid: source, iterations: 20, rate: .15}, controller.signal); if (!controller.signal.aborted && currentProject.current.terrain === source) {commit({...currentProject.current, terrain}); setMessage('Worker 平滑已完成（网格扩散模型）')}}
    catch (error) {if (!controller.signal.aborted) setMessage(String(error))} finally {if (activeJob.current === controller) setBusy(false)}
  }
  const common = {planet: project.planet, camera: project.camera, onCameraChange: (camera: WorldProject['camera']) => setProject(current => ({...current, camera})), terrain, layers: drawing, surfaceLayers, terrainStyle, quality, selection, onSelect: select, onSurfaceEdit: brush && !previewTime ? edit : undefined, style: {width: '100%', height: '100%'}}
  return <main className="studio"><header><a className="brand" href="/">◉ ORBCRAFT<span>WORLD STUDIO</span></a><a href="./packs/index.html" target="_blank" rel="noreferrer">内容包 · Content packs</a></header>
    <section className="workspace"><aside>
      <p className="eyebrow">BUILD · EXPLORE · COMPOSE</p><h1>你的世界，你来塑造。</h1>
      <label>世界包<select aria-label="世界包" value={project.planet.id} onChange={e => loadPack(e.target.value)}>{worldPacks.map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}</select></label>
      <label>渲染后端<select aria-label="渲染后端" value={backend} onChange={e => setBackend(e.target.value)}><option value="three">Three.js · GPU 星球</option><option value="canvas">Canvas / D3 · 多投影</option></select></label>
      {backend === 'canvas' ? <label>投影<select aria-label="投影" value={projection} onChange={e => setProjection(e.target.value as ProjectionId)}>{projections.map(p => <option key={p}>{p}</option>)}</select></label> : <label>地形实现<select aria-label="地形实现" value={lod} onChange={e => setLod(e.target.value as typeof lod)}><option value="sphere">固定网格 + GPU 高程</option><option value="quadtree">Cube-sphere 四叉树 LOD</option></select></label>}
      <details open><summary>性能与画质</summary><label>预设<select aria-label="画质预设" value={quality.preset ?? 'balanced'} onChange={e => setQuality({preset: e.target.value as QualityPreset})}><option value="performance">性能优先</option><option value="balanced">均衡</option><option value="quality">高画质</option></select></label>
        <label><input aria-label="自适应分辨率" type="checkbox" checked={effectiveQuality.adaptiveResolution} onChange={e => setQuality({...quality, adaptiveResolution: e.target.checked})} />自适应分辨率</label>
        <label>像素倍率上限 / {effectiveQuality.pixelRatio}<input aria-label="像素倍率上限" type="range" min={.5} max={3} step={.25} value={effectiveQuality.pixelRatio} onChange={e => setQuality({...quality, pixelRatio: +e.target.value})} /></label>
        <details><summary>自定义预算</summary>
          {([{key: 'sphereSegments', label: '球面细分', min: 16, max: 512, step: 16}, {key: 'lodMaxChunks', label: 'LOD 块上限', min: 6, max: 384, step: 6}, {key: 'lodMaxLevel', label: 'LOD 深度', min: 0, max: 12, step: 1}, {key: 'labelLimit', label: '标签上限', min: 0, max: 1000, step: 20}, {key: 'refinePixels', label: '平面精绘像素', min: 128, max: 2048, step: 128}, {key: 'refineDelayMs', label: '精绘等待毫秒', min: 0, max: 1000, step: 20}] as const).map(({key, label, min, max, step}) => <label key={key}>{label} / {effectiveQuality[key]}<input aria-label={label} type="range" min={min} max={max} step={step} value={effectiveQuality[key]} onChange={e => setQuality({...quality, [key]: +e.target.value})} /></label>)}
          <label><input aria-label="抗锯齿" type="checkbox" checked={effectiveQuality.antialias} onChange={e => setQuality({...quality, antialias: e.target.checked})} />抗锯齿</label>
        </details><p className="note">调整显示预算保留源地形与编辑数据。像素倍率受设备上限限制。</p>
      </details>
      <details open><summary>星球与地形</summary><label>半径 / km<input aria-label="半径" type="number" min={100} value={project.planet.radiusM / 1000} onChange={e => {const r = e.target.valueAsNumber; if (Number.isFinite(r) && r >= 100) commit({...project, planet: {...project.planet, radiusM: r * 1000}})}} /></label>
        <label>水位 / {seaLevel} m<input aria-label="水位" type="range" min={-2000} max={2000} step={100} value={seaLevel} onChange={e => setSeaLevel(+e.target.value)} /></label>
        <label>高程夸张 / {exaggeration}<input aria-label="高程夸张" type="range" min={1} max={30} value={exaggeration} onChange={e => setExaggeration(+e.target.value)} /></label>
        <label>随机种子<input aria-label="随机种子" type="number" value={seed} onChange={e => setSeed(+e.target.value)} /></label><button onClick={() => commit({...project, terrain: generateTerrain({seed, width: 257, height: 129, amplitudeM: 7000, oceanBiasM: 800, frequency: 3})})}>重新生成地形</button>
      </details>
      <details open><summary>组合图层</summary><label><input type="checkbox" checked={scalar} onChange={e => setScalar(e.target.checked)} />示意温度标量</label><label><input type="checkbox" checked={classes} onChange={e => setClasses(e.target.checked)} />示意群系分类</label>
        {project.layers.map(layer => <label key={layer.id}><input type="checkbox" checked={layer.visible} onChange={e => commit({...project, layers: project.layers.map(item => item.id === layer.id ? {...item, visible: e.target.checked} : item)})} />{layer.id} · {layer.features.length}</label>)}
      </details>
      <details open><summary>编辑器</summary><label>工具<select aria-label="编辑工具" value={tool} onChange={e => {setTool(e.target.value as Tool); setDraft([])}}>{(['navigate', 'point', 'line', 'polygon', 'raise', 'lower', 'flatten'] as Tool[]).map((id, i) => <option key={id} value={id}>{['浏览', '添加地点', '绘制路线', '绘制区域', '抬升地形', '降低地形', '整平地形'][i]}</option>)}</select></label>
        <label>名称<input aria-label="要素名称" value={label} onChange={e => setLabel(e.target.value)} /></label>
        {(tool === 'line' || tool === 'polygon') ? <button disabled={!!previewTime} onClick={finish}>完成绘制（{draft.length} 顶点）</button> : null}
        {brush ? <><label>笔刷半径 / km<input aria-label="笔刷半径" type="number" min={10} max={10000} value={brushRadius} onChange={e => setBrushRadius(+e.target.value)} /></label><label>强度 / m<input aria-label="笔刷强度" type="number" min={0} value={strength} onChange={e => setStrength(+e.target.value)} /></label></> : null}
        <div className="actions"><button disabled={!history.current.canUndo} onClick={() => setProject(history.current.undo())}>撤销</button><button disabled={!history.current.canRedo} onClick={() => setProject(history.current.redo())}>重做</button></div>
        {selection ? <button onClick={() => {commit({...project, layers: project.layers.map(layer => layer.id === selection.layerId ? {...layer, features: layer.features.filter(feature => feature.id !== selection.featureId)} : layer)}); setSelection(null)}}>删除所选要素</button> : null}
      </details>
      <details>
        <summary>大陆漂移与计算</summary><label><input type="checkbox" checked={drift} onChange={e => setDrift(e.target.checked)} />欧拉极运动学演示</label>
        <label>时间 / {time} Myr<input aria-label="模拟时间" type="range" min={-100} max={100} value={time} onChange={e => setTime(+e.target.value)} /></label>
        {previewTime ? <p aria-live="polite">{driftError || (activePreview?.time === previewTime ? `已显示 ${activePreview.time} Myr` : `正在计算 ${previewTime} Myr`)}</p> : null}
        <button disabled={busy} onClick={smooth}>{busy ? 'Worker 计算中…' : '运行地形平滑'}</button>
        <p className="note">地形和要素按同一组示意板块移动。板块分离处无高程数据。返回 0 Myr 或关闭漂移可继续绘制和使用笔刷。</p>
      </details>
      <ProductionPanel project={{...project,terrain}} seaLevelM={seaLevel} exaggeration={exaggeration}/>
      <details><summary>保存与加载</summary><button onClick={() => {const url = URL.createObjectURL(new Blob([encodeProject({...project, settings: {backend: backend as 'three' | 'canvas', projection, lod, seaLevelM: seaLevel, exaggeration, seed, scalar, classes, timeMyr: time, drift, quality}})], {type: 'application/json'})); const a = document.createElement('a'); a.href = url; a.download = `${project.planet.id}.orbcraft.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)}}>下载项目</button><button onClick={() => file.current!.click()}>打开项目</button><input ref={file} hidden type="file" accept=".json" aria-label="项目文件" onChange={async e => {try {const file = e.target.files?.[0]; if (!file) return; const next = decodeProject(await file.text()); restore(next); setMessage('项目已加载')} catch (error) {setMessage(String(error))}}} /><textarea aria-label="世界设定笔记" value={project.notes} onChange={e => setProject(current => ({...current, notes: e.target.value}))} /></details>
      <a href="/engines.html">外部引擎与组合示例 ↗</a>
      <a href="/stellaris.html">群星天体图鉴 ↗</a>
      <a href="/thematic.html">分级设色、航线与流场 ↗</a>
    </aside><div className="map-shell"><div className="map-title"><span>{project.name}</span><span>{backend === 'three' ? 'WEBGL2' : projection}</span></div>{backend === 'three' ? <ThreeCanvas {...common} lod={lod} /> : <PlanetCanvas {...common} projection={projection} />}<div className="map-bottom"><span>经度 {project.camera.longitude.toFixed(2)} · 纬度 {project.camera.latitude.toFixed(2)}</span><span>{selection?.featureId ?? '点击选择 / 绘制'}</span></div></div></section>
    <footer><output role="status">{message || '切换后端保留星球、地形、图层和相机状态。'}</output><span>AUTHOR SETTINGS · NOT OBSERVATIONS</span></footer>
  </main>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Studio /></StrictMode>)
