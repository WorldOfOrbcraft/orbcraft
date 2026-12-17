// Page for tests/browser/planet-028.spec.ts: ThreeCanvas draws its labels through createSurfaceProjector.
// `window.planet028Label(lon, lat)` puts one labelled point on a body with a 300 km ridge at 60-64 E and a plateau at 78-90 E.
import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ThreeCanvas} from '../../src/three/ThreeCanvas'

const width = 361, height = 181, values = new Float32Array(width * height)
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const l = x - 180, b = 90 - y
  values[y * width + x] = Math.abs(b) < 30 && ((l >= 60 && l <= 64) || (l >= 78 && l <= 90)) ? 300000 : 0
}
const terrain = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
declare global {interface Window {planet028Label: (lon: number, lat: number) => void}}
function Page() {
  const [[lon, lat], setLabel] = useState<[number, number]>([0, 0])
  window.planet028Label = (lon, lat) => setLabel([lon, lat])
  const layers = [{id: 'places', visible: true, features: [{id: 'a', label: 'A', geometry: {type: 'Point' as const, coordinates: [lon, lat]}}]}]
  return <ThreeCanvas planet={planet} camera={camera} onCameraChange={() => {}} terrain={terrain} layers={layers}
    terrainStyle={{seaLevelM: 0, exaggeration: 1, hillshade: false}} style={{width: 480, height: 360}} />
}
const planet = {id: 'p', name: 'P', radiusM: 1000000, coordinates: 'body-fixed-east-north-degrees' as const}, camera = {longitude: 0, latitude: 0, zoom: 1}
createRoot(document.getElementById('host')!).render(<Page />)
