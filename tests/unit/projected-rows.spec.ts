import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {defaultRasterCache, visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {projectedRows} from '../../src/terrain/projectedRows'
import type {ProjectionId} from '../../src/core/types'

// The row-wise inverse (0.28) must return the doubles that projection.invert returns, pixel for pixel.
const cameras = [
  {longitude: 20, latitude: 15, zoom: 1.2}, {longitude: 0, latitude: 0, zoom: 0.4}, {longitude: -179.99, latitude: -61, zoom: 2.3},
  {longitude: 543.25, latitude: 33.3, zoom: 0.9}, {longitude: 180, latitude: 0, zoom: 3}, {longitude: 0, latitude: 72, zoom: 1},
  {longitude: -73.5, latitude: -0.0001, zoom: 4.6}, {longitude: 77, latitude: -89, zoom: 0}, {longitude: -1e-9, latitude: 1e-9, zoom: 0.05},
]
const kinds: ProjectionId[] = ['natural-earth', 'equal-earth', 'equirectangular']

function pixels(kind: ProjectionId, camera: typeof cameras[number], fast: boolean, size = {width: 160, height: 90}) {
  const viewport = {width: 640, height: 360}
  const frame = {camera, viewport, ...size}
  const projection = createProjection(kind, camera, viewport)
  const out: number[] = []
  const cache = fast ? defaultRasterCache(kind) : undefined
  cache?.clear()
  visitProjectedPixels(projection, kind, frame, (offset, p) => { out.push(offset, p[0], p[1]) }, cache, fast ? 'k' + Math.random() : undefined)
  return out
}

test('the fast scan visits the pixels of the general one with the same doubles', () => {
  // Interior pixels take the row-wise inverse; pixels skipped outside the map's outline must be ones the general
  // path rejects. Odd sizes put pixel centres close to the outline.
  for (const size of [{width: 160, height: 90}, {width: 317, height: 211}]) for (const kind of kinds) for (const camera of cameras) {
    const general = pixels(kind, camera, false, size), fast = pixels(kind, camera, true, size)
    expect(fast.length).toBe(general.length)
    let differ = 0
    for (let i = 0; i < fast.length; i++) if (!Object.is(fast[i], general[i])) differ++
    expect({kind, camera, differ}).toEqual({kind, camera, differ: 0})
  }
})

test('every row on the map passes the probe on a projection made by createProjection', () => {
  for (const kind of kinds) for (const camera of cameras) {
    const viewport = {width: 640, height: 360}, projection = createProjection(kind, camera, viewport)
    const rows = projectedRows(projection, kind, camera)!
    // Rows past a pole (where d3's own Newton solve does not converge) never reach the fast path: the scan gives them no
    // interior. They may fail the probe and then keep the general path.
    let passed = 0, onMap = 0
    for (let y = 0.5; y < 360; y += 4) {
      const p = projection.invert!([321, y])
      if (!p || !(Math.abs(p[1]) < 89.99)) continue
      onMap++
      if (rows(y, 321)) passed++
    }
    expect(onMap).toBeGreaterThan(10)
    expect(passed).toBe(onMap)
  }
})

test('a projection changed after createProjection falls back row by row', () => {
  const camera = cameras[0], viewport = {width: 640, height: 360}
  const projection = createProjection('natural-earth', camera, viewport).rotate([-21, -15, 0])
  const rows = projectedRows(projection, 'natural-earth', camera)!
  expect(rows(180.5, 321)).toBeUndefined()
  expect(projectedRows(createProjection('mercator', camera, viewport), 'mercator', camera)).toBeUndefined()
  expect(projectedRows(createProjection('natural-earth', camera, viewport).reflectX(true), 'natural-earth', camera)).toBeUndefined()
})

test('a sweep of random cameras keeps the visits and doubles of the general scan', () => {
  let seed = 2805
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < 24; i++) {
    const camera = {longitude: random() * 720 - 360, latitude: random() * 170 - 85, zoom: random() * 5}
    const kind = kinds[i % 3], size = {width: 97 + i, height: 61 + i}
    const general = pixels(kind, camera, false, size), fast = pixels(kind, camera, true, size)
    expect(fast.length).toBe(general.length)
    expect(fast.every((v, j) => Object.is(v, general[j]))).toBe(true)
  }
})
