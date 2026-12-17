import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {PlanetCanvas} from '../../src/react/PlanetCanvas'
import {createProjection} from '../../src/core/projection'
import {lcg} from '../../src/core/random'
import type {Camera, LonLat, MapSelection, VectorLayer} from '../../src/core/types'
import {viewGeometry} from '../../src/overlays/viewGeometry'
import {viewRuns} from '../../src/overlays/viewRuns'

const viewport = {width: 900, height: 600}
const home = {longitude: 0, latitude: 0, zoom: 7}
const planet = {id: 'benchmark', name: 'Benchmark', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'} as const
const canvasStyle = {ocean: '#122633', graticule: false}
const quality = {pixelRatio: 1, refineDelayMs: 95}
const random = lcg(28)

/** 250,000 vertices, on the equator and on coast-like traverses farther north and south. */
const features: VectorLayer['features'] = Array.from({length: 50}, (_, line) => {
  const latitude = line === 0 ? 0 : 9 + 2.5 * (line % 25), phase = random() * 2 * Math.PI
  const coordinates = Array.from({length: 5000}, (_, i) => {
    const longitude = -170 + 340 * i / 4999
    const lat = line === 0 ? 0 : (line % 2 ? -1 : 1) * (latitude + Math.sin(longitude * .06 + phase) * 2 + Math.sin(longitude * .43) * .22)
    return [longitude, lat]
  })
  return {id: line === 0 ? 'equator' : 'coast-' + line, geometry: {type: 'LineString', coordinates}, stroke: '#8395a3', width: 2}
})
const layers: readonly VectorLayer[] = [{id: 'synthetic', visible: true, features: [
  ...features,
  {id: 'parcel', geometry: {type: 'Polygon', coordinates: [[[-2.2, -1.25], [-2.2, -.4], [-1.3, -.4], [-1.3, -1.25], [-2.2, -1.25]]]}, fill: '#70855d', stroke: '#bddc78'},
  {id: 'station', geometry: {type: 'Point', coordinates: [1.25, 1.25]}, fill: '#ffda55', radius: 6},
]}]
const points = [[-.45, 0], [-1.75, -.8], [1.25, 1.25], [1.9, -1.4]] as const
const hits: Array<MapSelection | null> = []
const pickMs: number[] = []
let pointerUpAt = 0
const frames: Array<{number: number; cpuMs: number; camera: Camera}> = []
const mode = new URLSearchParams(location.search).get('mode')

function App() {
  const [camera, setCamera] = useState(home), [visible, showVectors] = useState(false)
  async function draw(load: boolean) {
    const number = current().number
    if (load) showVectors(true)
    else setCamera(prev => ({...prev}))
    while (current().number === number) await new Promise(requestAnimationFrame)
    return current()
  }
  Object.assign(window, {planetVector: {
    draw, current, frames: () => frames.splice(0), hits: () => ({selections: hits.splice(0), pickMs: pickMs.splice(0)}),
    png: () => canvas().toDataURL(),
    points: () => {
      const projection = createProjection('mercator', current().camera, viewport)
      return points.map(point => projection([...point] as LonLat)!)
    },
    culling: () => ({stretches: viewRuns.stretches, lines: viewRuns.lines, prepared: viewRuns.prepared}),
  }})
  return <PlanetCanvas planet={planet} camera={camera} projection="mercator" onCameraChange={setCamera}
    layers={visible ? layers : undefined} canvasStyle={canvasStyle} quality={quality}
    vectorView={mode === 'view' ? viewGeometry : undefined} style={viewport}
    onSelect={hit => {pickMs.push(performance.now() - pointerUpAt); hits.push(hit)}} />
}

const canvas = () => document.querySelectorAll('canvas')[1]
function current() {
  const {renderCount, cpuMs, camera} = canvas().dataset
  return {number: Number(renderCount), cpuMs: Number(cpuMs), camera: JSON.parse(camera!) as Camera}
}
const host = document.getElementById('host')!
host.addEventListener('pointerup', () => {pointerUpAt = performance.now()}, {capture: true})
new MutationObserver(records => {
  if (records.some(record => record.attributeName === 'data-cpu-ms')) frames.push(current())
}).observe(host, {attributes: true, subtree: true, attributeFilter: ['data-cpu-ms']})
createRoot(host).render(<App />)

export interface PlanetVectorFixture {
  draw(load: boolean): Promise<ReturnType<typeof current>>
  current(): ReturnType<typeof current>
  frames(): typeof frames
  hits(): {selections: typeof hits; pickMs: number[]}
  png(): string
  points(): Array<[number, number]>
  culling(): {stretches: number; lines: number; prepared: number}
}
declare global {interface Window {planetVector: PlanetVectorFixture}}
