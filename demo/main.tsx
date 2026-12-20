import {StrictMode, useMemo, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {viewGeometry} from '../src/overlays/viewGeometry'
import {PlanetCanvas} from '../src/react'
import {surfaceDistanceM, type Camera, type MapSelection, type ProjectionId} from '../src/index'
import {projectionCatalog, registerExtendedProjections} from '../src/projections'
import {planet, layers, makeTerrain} from './planet'
import {DistortionOverlay, DistortionReadout, type DistortionView} from './distortion'
import './style.css'
registerExtendedProjections()
const legacyNames: Partial<Record<ProjectionId, string>> = {'orthographic': '球面 · Orthographic', 'equal-earth': '等积 · Equal Earth', 'mercator': '墨卡托 · Mercator', 'equirectangular': '等距圆柱 · Equirectangular', 'natural-earth': '自然地球 · Natural Earth'}
const names = Object.fromEntries(projectionCatalog.map(d => [d.id, legacyNames[d.id] ?? `${d.name.zh} · ${d.name.en}`])) as Record<ProjectionId, string>
const projections = projectionCatalog.map(d => d.id)
function App() {
  const [camera, setCamera] = useState<Camera>({longitude: 0, latitude: 0, zoom: 1.7})
  const [projection, setProjection] = useState<ProjectionId>('orthographic')
  const [radius, setRadius] = useState(planet.radiusM)
  const [terrainVisible, setTerrainVisible] = useState(true), [gridVisible, setGridVisible] = useState(true)
  const [seaLevelM, setSeaLevel] = useState(0), [selection, setSelection] = useState<MapSelection | null>(null)
  const [status, setStatus] = useState('loading'), [picked, setPicked] = useState<[number, number] | null>(null)
  const [distortion, setDistortion] = useState<DistortionView>('off')
  const terrain = useMemo(makeTerrain, [])
  const body = useMemo(() => ({...planet, radiusM: radius}), [radius])
  const terrainStyle = useMemo(() => ({seaLevelM, exaggeration: 3, hillshade: true}), [seaLevelM])
  const canvasStyle = useMemo(() => ({ocean: '#102c43', grid: '#5c8293', graticule: gridVisible}), [gridVisible])
  return <main>
    <header><a href="#map" className="brand">◉ ORBCRAFT<span>PLANETARY CANVAS</span></a><a href="/studio.html" style={{color: '#e0bf8a'}}>打开 Studio ↗</a></header>
    <section className="workspace">
      <aside>
        <p className="eyebrow">A WORLD OF YOUR OWN</p><h1>从一颗星球开始。</h1>
        <p className="intro">同一套画布，连接球面、平面与地形。这里是一颗程序生成的虚构星球。</p>
        <label>视图 / Projection<select aria-label="投影" value={projection} onChange={event => setProjection(event.target.value as ProjectionId)}>{projections.map(id => <option value={id} key={id}>{names[id]}</option>)}</select></label>
        <label>畸变 / Distortion<select aria-label="畸变" value={distortion} onChange={event => setDistortion(event.target.value as DistortionView)}><option value="off">不显示</option><option value="tissot">Tissot 指示椭圆</option></select></label>
        {distortion === 'tissot' && <DistortionReadout projection={projection} />}
        <label>星球半径 / km<input aria-label="星球半径" type="number" min={100} max={100000} step={100} value={radius / 1000} onChange={event => {const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= 100 && value <= 100000) setRadius(value * 1000)}} /></label>
        <div className="switches"><label><input type="checkbox" checked={terrainVisible} onChange={event => setTerrainVisible(event.target.checked)} />高程地形</label><label><input type="checkbox" checked={gridVisible} onChange={event => setGridVisible(event.target.checked)} />经纬网</label></div>
        <label>水位 / {seaLevelM} m<input aria-label="水位" type="range" min={-2000} max={2000} step={100} value={seaLevelM} onChange={event => setSeaLevel(Number(event.target.value))} /></label>
        <button onClick={() => setCamera({longitude: 0, latitude: 0, zoom: 1.7})}>回到初始视角 ↗</button>
        <div className="note">拖动旋转 · 滚轮或双指缩放<br />方向键平移 · + / − 缩放 · Home 复位</div>
      </aside>
      <div className="map-shell" id="map">
        <div className="map-title"><span>PELAGOS</span><span>虚构地形 · 非地球数据</span></div>
        <PlanetCanvas vectorView={viewGeometry} planet={body} camera={camera} projection={projection} onCameraChange={setCamera} terrain={terrainVisible ? terrain : undefined} terrainStyle={terrainStyle} canvasStyle={canvasStyle} layers={layers} selection={selection} onSelect={(next, position) => {setSelection(next); setPicked(position)}} onTerrainStatus={setStatus} style={{width: '100%', height: '100%'}} />
        {distortion === 'tissot' && <DistortionOverlay projection={projection} camera={camera} />}
        <div className="map-bottom"><span data-testid="camera-readout">{camera.latitude.toFixed(2)}° N / {camera.longitude.toFixed(2)}° E</span><span>{terrainVisible ? `地形 ${status}` : '矢量视图'} · Z {camera.zoom.toFixed(2)}</span></div>
      </div>
    </section>
    <nav className="showcase-links" aria-label="功能与内容包">
      <a href="/graph.html">生命分类图谱</a>
      <a href="/packs/index.html">浏览内容包</a><a href="/packs/solar/inventory/index.zh-Hans.html">太阳系天体目录</a>
      <a href="/thematic.html">专题地图</a><a href="/gas.html">气态行星</a>
      <a href="/engines.html">引擎集成</a><a href="/host.html">宿主示例</a>
    </nav>
    <footer><span>BODY-FIXED COORDINATES · METRES · SPHERICAL GEOMETRY</span><output aria-live="polite">{picked ? `${selection?.featureId ?? '表面'} · 距原点 ${(surfaceDistanceM(body, [0, 0], picked) / 1000).toFixed(1)} km` : '点选地图，查看星球表面距离'}</output></footer>
  </main>
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
