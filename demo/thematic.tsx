import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {choroplethLayer, flowLayer, greatCircleArcLayer, gridFlowField} from '../src/adapters'
import {type Camera, type MapSelection} from '../src'
import {viewGeometry} from '../src/overlays/viewGeometry'
import {PlanetCanvas} from '../src/react'
import {ThreeCanvas} from '../src/three/ThreeCanvas'
import {type ElevationGridView} from '../src/terrain/grid'
import {planet} from './planet'
import './style.css'

const initialCamera: Camera = {longitude: 0, latitude: 0, zoom: 2.25}
const colors = ['#325d77', '#387f85', '#79b3a0']
const indexLayer = choroplethLayer('index', [
  {id: 'central', label: '中部盆地 · 64', value: 64, geometry: {type: 'Polygon', coordinates: [[[-19, -14], [10, -15], [20, 3], [12, 18], [-12, 19], [-25, 6], [-19, -14]]]}},
  {id: 'west', label: '西部半岛 · 28', value: 28, geometry: {type: 'Polygon', coordinates: [[[-81, -5], [-56, -14], [-31, 5], [-42, 28], [-67, 21], [-81, -5]]]}},
  {id: 'east', label: '东部群岛 · 92', value: 92, geometry: {type: 'MultiPolygon', coordinates: [[[[26, 17], [51, 25], [68, 16], [58, -5], [33, -7], [26, 17]]], [[[53, -16], [63, -10], [70, -19], [62, -28], [53, -16]]]]}},
  {id: 'south', label: '南部海岸 · 无数据', value: null, geometry: {type: 'Polygon', coordinates: [[[-16, -27], [10, -28], [29, -46], [-1, -49], [-20, -39], [-16, -27]]]}},
], {thresholds: [40, 75], colors, noDataColor: '#5c6369', stroke: '#a8ced1'})

const routeLayer = greatCircleArcLayer('routes', [
  {id: 'equator', label: '赤道航线', from: [-56, 0], to: [56, 0]},
  {id: 'northern', label: '北部航线', from: [-56, 24], to: [59, 18], color: '#edb778'},
  {id: 'southern', label: '南部航线', from: [-48, -31], to: [63, -16], color: '#e2a263'},
])

function velocityGrid(values: number[]): ElevationGridView {
  return {bounds: [-180, -90, 180, 90], width: 3, height: 3, values}
}

const field = gridFlowField(velocityGrid([8, 8, 8, 26, 26, 26, 10, 10, 10]), velocityGrid([-9, -13, -9, 0, 0, 0, 8, 13, 8]))
const flowLines = flowLayer('wind', planet, [-40, -29, -18, -9, 0, 9, 18, 29, 40].map(latitude => ({
  id: `seed-${latitude}`, label: `风场轨迹 · ${latitude}°`, position: [-56, latitude],
})), field, {steps: 18, stepSeconds: 18_000})

const views = {
  index: {title: '区域指数', caption: '按数值区间着色。灰色区域缺少数据。', layer: indexLayer},
  routes: {title: '大圆航线', caption: '沿球面最短路径连接起点和终点。', layer: routeLayer},
  wind: {title: '风场流线', caption: '从同一组采样点追踪静态风场，箭头标明流向。', layer: flowLines},
}

function App() {
  const [mode, setMode] = useState<keyof typeof views>('index')
  const [backend, setBackend] = useState('canvas')
  const [camera, setCamera] = useState(initialCamera)
  const [selection, setSelection] = useState<MapSelection | null>(null)
  const view = views[mode], label = view.layer.features.find(feature => feature.id === selection?.featureId)?.label
  const scene = {planet, camera, onCameraChange: setCamera, layers: [view.layer], selection, onSelect: setSelection, style: {position: 'absolute' as const, inset: 0}}
  return <main>
    <header><a className="brand" href="./index.html">◉ ORBCRAFT</a></header>
    <section className="workspace">
      <aside>
        <h1>专题图层</h1>
        <p className="intro">Pelagos 示意数据。切换图层，点击地图查看所选区域、航线或流线。</p>
        <label>图层<select aria-label="专题图层" value={mode} onChange={event => {setMode(event.target.value as keyof typeof views); setSelection(null)}}>
          {Object.entries(views).map(([id, item]) => <option key={id} value={id}>{item.title}</option>)}
        </select></label>
        <label>渲染后端<select value={backend} onChange={event => setBackend(event.target.value)}>
          <option value="canvas">Canvas · 平面</option><option value="three">Three · 球面</option>
        </select></label>
        <p className="note">{view.caption}</p>
        {mode === 'index' && <ul>{['低于 40', '40 至低于 75', '75 及以上', '无数据'].map((name, i) => <li key={name} style={{color: [...colors, '#9ba2aa'][i]}}>{name}</li>)}</ul>}
        <button onClick={() => {setCamera(initialCamera); setSelection(null)}}>重置视角</button>
      </aside>
      <div className="map-shell">
        {backend === 'canvas' ? <PlanetCanvas vectorView={viewGeometry} {...scene} projection="equirectangular"/> : <ThreeCanvas {...scene} />}
      </div>
    </section>
    <footer><output aria-live="polite">{label ?? '未选中要素'}</output></footer>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
