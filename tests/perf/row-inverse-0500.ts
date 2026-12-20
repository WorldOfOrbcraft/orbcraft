// 0.50: the row inverses of ./projections/row-inverse with the outline's outside skipped, against 0.49's span-only
// plans and the exact inverse. Same pixels checked for every run.
//   rtk proxy bun tests/perf/row-inverse-0500.ts [--runs 3]
import {createProjection} from '../../src/core/projection'
import type {ProjectionId} from '../../src/core/types'
import {visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {fastInverse, registerRowInverse} from '../../src/terrain/fastInverse'
import {cylinderRowInverseIds, cylinderRowInverseWith, registerCylinderRowInverses} from '../../src/projections/rowInverse'
for (const id of cylinderRowInverseIds) (await import(`../../src/projections/by-id/${id}.ts`)).register()

const arg = (name: string, fallback: number) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : fallback }
const runs = arg('--runs', 3)
const viewport = {width: 1280, height: 720}
const ids: ProjectionId[] = ['putnins-p2', 'putnins-p6', 'kavrayskiy-5', 'wagner-2', 'hatano', 'hobo-dyer', 'braun', 'gall-isographic', 'winkel-1']
const cameras = [{longitude: 0, latitude: 0, zoom: 1.2}, {longitude: 30, latitude: 0, zoom: 1.6}, {longitude: 0, latitude: 0, zoom: 4}]
const register = (skipOutside: boolean) => {
  const factory = cylinderRowInverseWith({skipOutside})
  const removals = cylinderRowInverseIds.map(id => registerRowInverse(id, factory))
  return () => { for (const remove of removals) remove() }
}
const scan = (id: ProjectionId, camera: typeof cameras[number], inverse?: typeof fastInverse) => {
  const projection = createProjection(id, camera, viewport)
  const out = new Float64Array(2 * viewport.width * viewport.height).fill(NaN)
  const t0 = performance.now()
  visitProjectedPixels(projection, id, {camera, viewport, width: viewport.width, height: viewport.height, inverse}, (offset, p) => { out[offset / 2] = p[0]; out[offset / 2 + 1] = p[1] })
  return {ms: performance.now() - t0, out}
}
const min = (xs: number[]) => Math.min(...xs)
console.log('| projection | zoom | exact ms | 0.49 fast ms | 0.50 fast ms | 0.49 → 0.50 | same pixels as 0.49 |')
console.log('| --- | ---: | ---: | ---: | ---: | ---: | --- |')
void registerCylinderRowInverses
for (const id of ids) for (const camera of cameras) {
  const exact: number[] = [], old: number[] = [], now: number[] = []
  let same = true
  for (let r = 0; r < runs; r++) {
    exact.push(scan(id, camera).ms)
    let off = register(false)
    const a = scan(id, camera, fastInverse); off()
    off = register(true)
    const b = scan(id, camera, fastInverse); off()
    old.push(a.ms); now.push(b.ms)
    for (let i = 0; i < a.out.length; i++) if (!Object.is(a.out[i], b.out[i])) { same = false; break }
  }
  console.log(`| ${id} | ${camera.zoom} | ${min(exact).toFixed(1)} | ${min(old).toFixed(1)} | ${min(now).toFixed(1)} | ${(min(old) / min(now)).toFixed(2)}× | ${same ? 'yes' : 'NO'} |`)
}
