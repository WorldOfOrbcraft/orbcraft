// Records what createProjection gave for the five projections of 0.14.4, so that
// projections.spec.ts can hold the catalogue to the same values. Run once on 9dc971d.
import {writeFileSync} from 'node:fs'
import {createProjection, normalizeCamera, zoomCamera, panCamera} from '../../../src/core/projection.ts'
const kinds = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'] as const
const cameras = [{longitude: 0, latitude: 0, zoom: 0}, {longitude: 20, latitude: 15, zoom: 1.2}, {longitude: -170, latitude: -60, zoom: 3.5},
  {longitude: 179.5, latitude: 88, zoom: 6}, {longitude: 400, latitude: -95, zoom: -2}, {longitude: -45.25, latitude: 40.5, zoom: 2}]
const viewports = [{width: 390, height: 700}, {width: 1280, height: 720}]
const points = []
for (let lon = -180; lon <= 180; lon += 22.5) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
const records = []
for (const kind of kinds) for (const camera of cameras) for (const viewport of viewports) {
  const p = createProjection(kind, camera, viewport)
  const pixels = []
  for (let x = 0; x <= viewport.width; x += viewport.width / 8) for (let y = 0; y <= viewport.height; y += viewport.height / 8) pixels.push([x, y])
  records.push({kind, camera, viewport, scale: p.scale(), rotate: p.rotate(), center: p.center(), translate: p.translate(), clipExtent: p.clipExtent(), clipAngle: p.clipAngle() ?? null,
    normalized: normalizeCamera(camera, kind), projected: points.map(point => p(point as [number, number])), inverted: pixels.map(pixel => p.invert!(pixel as [number, number])),
    zoomed: zoomCamera(camera, kind, viewport, camera.zoom + .7, [viewport.width * .3, viewport.height * .6]), panned: panCamera(camera, kind, viewport, 37, -21)})
}
writeFileSync(new URL('./projection-legacy.json', import.meta.url), JSON.stringify(records))
