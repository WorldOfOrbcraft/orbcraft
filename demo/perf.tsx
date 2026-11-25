import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ThreeCanvas} from '../src/three'
import {PlanetCanvas} from '../src/react'
import {generateTerrain} from '../src/terrain/procedural'
import type {Camera, VectorLayer, SurfaceLayer, QualityPreset} from '../src'
import {runSimulation} from '../src/simulation'
const planet = {id: 'benchmark', name: 'Benchmark', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees' as const}
const terrain = generateTerrain({width: 1025, height: 513, seed: 73, amplitudeM: 8000, oceanBiasM: 1000, frequency: 3})
const params = new URLSearchParams(location.search), count = Number(params.get('points') ?? 1000), backend = params.get('backend') ?? 'sphere'
const quality = {preset: (params.get('quality') ?? 'balanced') as QualityPreset}
const layers: VectorLayer[] = [{id: 'points', visible: true, features: Array.from({length: count}, (_, i) => ({id: String(i), label: `Place ${i}`, geometry: {type: 'Point', coordinates: [(i * 137.507764) % 360 - 180, Math.asin(2 * (i + .5) / count - 1) * 180 / Math.PI]}, fill: '#ffcc88'}))}]
const surfaces: SurfaceLayer[] = [{id: 'scalar', kind: 'scalar', grid: terrain, domain: [-8000, 8000], palette: ['#1d467e', '#d5bc72'], opacity: .35}]
declare global {interface Window {orbcraftPerf: {move(camera: Camera): void; layers(visible: boolean): void; simulate(signal?: AbortSignal): Promise<unknown>}}}
function Fixture() {
  const [camera, setCamera] = useState<Camera>({longitude: 0, latitude: 0, zoom: 1}), [shown, setShown] = useState(true)
  window.orbcraftPerf = {move: setCamera, layers: setShown, simulate: signal => runSimulation({kind: 'diffusion', grid: terrain, iterations: 20, rate: .15}, signal)}
  const common = {planet, camera, onCameraChange: setCamera, terrain, layers: shown ? layers : [], surfaceLayers: surfaces, quality, style: {width: 960, height: 640}}
  return backend === 'canvas' ? <PlanetCanvas {...common} projection="equal-earth" /> : <ThreeCanvas {...common} lod={backend === 'quadtree' ? 'quadtree' : 'sphere'} />
}
createRoot(document.getElementById('root')!).render(<Fixture />)
