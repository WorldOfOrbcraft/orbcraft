import {expect, it} from 'vitest'
import {temporalScalarLayer, type ScalarLayer} from '../../src/core/scene'
import {paintSurfaceLayers} from '../../src/terrain/surface'
import {createSurfaceMaterial} from '../../src/three/material'

it('blends values before colouring, reuses frame textures, and preserves coverage gaps', () => {
  const style = {kind: 'scalar', id: 'history', palette: ['#000000', '#ffffff'], domain: [0, 100], opacity: 1} as const
  const frames = [0, 100].map(time => ({time, value: {
    width: 2, height: 2, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: new Float32Array(4).fill(time),
  }}))
  const timeline = (time: number) => temporalScalarLayer({...style, domain: [0, 100]}, frames, time)
  const frame = {id: 1, planet: {id: 'p', name: 'P', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 10000},
    projection: 'orthographic' as const, camera: {longitude: 0, latitude: 0, zoom: 1}, viewport: {width: 100, height: 100},
    width: 1, height: 1, style: {seaLevelM: 0, exaggeration: 1, hillshade: false}}
  const paint = (layer: ScalarLayer) => Array.from(paintSurfaceLayers(new Uint8ClampedArray(4), [layer], frame))
  expect(timeline(-1)).toBeNull()
  expect(paint(timeline(50)!)).toEqual([128,128,128,255])
  const surface = createSurfaceMaterial()
  surface.setLayers([timeline(20)!])
  const {overlay0, next0, mix0} = surface.material.uniforms
  const before = [overlay0.value, next0.value]
  surface.setLayers([timeline(80)!])
  expect(overlay0.value).toBe(before[0])
  expect(next0.value).toBe(before[1])
  expect(mix0.value).toBe(.8)
  frames[1].value.values.fill(NaN)
  expect(paint(timeline(50)!)).toEqual([0,0,0,0])
  expect(paint(timeline(0)!)).toEqual([0,0,0,255])
  surface.dispose()
})
