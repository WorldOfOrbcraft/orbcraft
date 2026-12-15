import React, {useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {geoPath} from 'd3-geo'
import {CameraView, useCameraView} from '../../dist/react-camera.js'
import {defaultGestures, mapCameras, mountCameraView} from '../../dist/view-interact.js'
import {domPicker, pickLine, screenShape, shapePicker} from '../../dist/overlays-pick.js'

// 0.19.0 lib-interact: the React binding of mountCameraView (tests/browser/camera-view.spec.ts). Three maps of the
// same cells: A draws an SVG with React (`CameraView`, a render per frame; its children are counted, and the page
// around it, which holds no frame state, apart), B draws a canvas outside React
// (`useCameraView` with frameState: false), C is the hand-written binding serina-atlas's MapView.tsx has (a mount-once
// effect, a ref of the props, a frame state). Every render and every frame is counted.
const cells: {id: string; geometry: GeoJSON.Polygon}[] = []
for (let lon = -180; lon < 180; lon += 30) for (let lat = -80; lat < 80; lat += 20)
  cells.push({id: `${lon}_${lat}`, geometry: {type: 'Polygon', coordinates: [[[lon, lat], [lon, lat + 20], [lon + 30, lat + 20], [lon + 30, lat], [lon, lat]]]}})
const stats = {renders: {a: 0, b: 0, c: 0, page: 0}, frames: {a: 0, b: 0, c: 0}, picks: [] as unknown[], models: 0}
Object.assign(window, {stats})
const style = {width: 400, height: 300, touchAction: 'none', position: 'relative'} as const

function MapA() {
  stats.renders.page++
  const [kind, setKind] = useState<'orthographic' | 'equirectangular'>('orthographic')
  const model = useMemo(() => {stats.models++; return {...mapCameras(kind), kind}}, [kind])
  const [selected, setSelected] = useState<string | null>(null)
  const host = useRef<HTMLDivElement | null>(null)
  return <>
    <button id="switch" onClick={() => setKind(kind === 'orthographic' ? 'equirectangular' : 'orthographic')}>switch</button>
    <output id="selected">{selected ?? ''}</output>
    <CameraView id="a" style={style} aria-label="Map A" model={model} camera={{longitude: 10, latitude: 20, zoom: 1}}
      gestures={[...defaultGestures()]}
      render={frame => {stats.frames.a++; Object.assign(window, {lastA: frame})}}
      onView={view => {Object.assign(window, {viewA: view}); host.current = view ? document.getElementById('a') as HTMLDivElement : null}}
      onPick={pixel => {
        const svg = host.current!.querySelector('svg')!
        const pick = domPicker(svg, element => element.getAttribute('data-id'))
        const hit = pick(pixel, 4)
        stats.picks.push({pixel, id: hit?.item ?? null})
        setSelected(hit?.item ?? null)
      }}>
      {frame => {
        stats.renders.a++
        const path = geoPath(frame.projection)
        return <svg width={frame.viewport.width} height={frame.viewport.height} style={{display: 'block'}}>
          {cells.map(cell => {const d = path(cell.geometry); return d ? <path key={cell.id} data-id={cell.id} d={d} fill={cell.id === selected ? '#c33' : '#9bd'} stroke="#fff" /> : null})}
        </svg>
      }}
    </CameraView>
  </>
}

function MapB() {
  stats.renders.b++
  const canvas = useRef<HTMLCanvasElement>(null)
  const model = useMemo(() => mapCameras('orthographic'), [])
  const {ref} = useCameraView({model, camera: {longitude: 10, latitude: 20, zoom: 1}, frameState: false, render(frame) {
    stats.frames.b++
    const ctx = canvas.current!.getContext('2d')!
    ctx.clearRect(0, 0, 400, 300)
    ctx.beginPath(); geoPath(frame.projection, ctx)({type: 'Sphere'}); ctx.fill()
  }})
  return <div id="b" ref={ref} tabIndex={0} style={style}><canvas ref={canvas} width={400} height={300} /></div>
}

function MapC() {
  stats.renders.c++
  const host = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<unknown>(null)
  const live = useRef({frame})
  live.current = {frame}
  useEffect(() => {
    const view = mountCameraView(host.current!, {model: mapCameras('orthographic'), camera: {longitude: 10, latitude: 20, zoom: 1}, render: next => {stats.frames.c++; setFrame(next)}})
    return () => view.dispose()
  }, [])
  return <div id="c" ref={host} tabIndex={0} style={style}>{frame ? 'drawn' : ''}</div>
}

// 0.25.0 (docs/view-0250.md; orions-arm): a controlled camera. The page keeps the camera in its state and gets it back
// late (as a router does), buttons move it, and one switches the map and the camera in one render.
function MapD() {
  const [state, setState] = useState<{kind: 'orthographic' | 'equirectangular'; camera: {longitude: number; latitude: number; zoom: number}}>({kind: 'orthographic', camera: {longitude: 10, latitude: 20, zoom: 1}})
  const model = useMemo(() => ({...mapCameras(state.kind), kind: state.kind}), [state.kind])
  const {ref, view} = useCameraView({model, camera: state.camera, controlled: true, frameState: false,
    onCameraChange: camera => {setTimeout(() => setState(at => ({...at, camera})), 30)}})
  useEffect(() => {Object.assign(window, {viewD: view, stateD: state})})
  return <>
    <button id="goto" onClick={() => setState(at => ({...at, camera: {longitude: 100, latitude: -20, zoom: 2}}))}>goto</button>
    <button id="switch-d" onClick={() => setState({kind: state.kind === 'orthographic' ? 'equirectangular' : 'orthographic', camera: {longitude: -50, latitude: 5, zoom: 1.5}})}>switch d</button>
    <div id="d" ref={ref} tabIndex={0} style={style} />
  </>
}

Object.assign(window, {shapePicker, screenShape, pickLine, cells})
// ?strict: under StrictMode (effects mount, unmount and mount again), for the checks of behaviour, not the counts.
const maps = <><div style={{display: 'flex', gap: 8, alignItems: 'flex-start'}}><div><MapA /></div><MapB /><MapC /></div><MapD /></>
createRoot(document.getElementById('host')!).render(location.search.includes('strict') ? <React.StrictMode>{maps}</React.StrictMode> : maps)

declare global {
  interface Window {
    stats: typeof stats
    lastA: {projection: import('d3-geo').GeoProjection; camera: import('../../src/core/types').Camera}
    viewA: {controller: {model: {kind: string}}}
    viewD: {controller: {model: {kind: string}; camera: import('../../src/core/types').Camera}}
    stateD: {kind: string; camera: import('../../src/core/types').Camera}
    cells: typeof cells
    shapePicker: typeof shapePicker
    screenShape: typeof screenShape
    pickLine: typeof pickLine
  }
}
