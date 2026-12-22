// Mega-Chad: modern-elevation constraint experiment on NOAA ETOPO 2022 60″ (CC0).
//
// The water bodies are the cells of today's terrain that lie below a published
// palaeo-lake level and connect to present Lake Chad. This is NOT a palaeo-DEM and
// NOT a traced palaeoshoreline: Holocene deposition, deflation (Bodélé), dunes and
// tectonics changed the surface since then. Levels and ages come from the cited
// papers (stages.json); nothing here invents an age or a height.
//
//   rtk bun tools/paleo/megachad/build.ts [hydroDir] [outDir]
//
// hydroDir defaults to ../worldoforbcraft.github.io/assets/hydro (the unresampled
// 21600 × 10800 grid, see that repo's docs/hydro.md). outDir defaults to
// public/packs/paleo/megachad. Diagnostics go to .local/paleo/megachad/work/.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {geoArea} from 'd3-geo'
import type {Feature, FeatureCollection, MultiPolygon} from '../../../src/core/geojson'
import {hydroSource} from '../hydroSource'
import {EARTH_RADIUS_M as R} from '../../../src/core/physicalConstants'
import {spillLevelsI16} from '../../../src/terrain/spill'
import {basinCell, basinZones, type BasinPoint} from '../../../src/terrain/basins'
import {contourAreas} from '../../../src/data/contours'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const source = resolve(process.argv[2] ?? resolve(root, '../worldoforbcraft.github.io/assets/hydro'))
const out = resolve(process.argv[3] ?? resolve(root, 'public/packs/paleo/megachad'))
const work = resolve(root, '.local/paleo/megachad/work')
const config = JSON.parse(readFileSync(resolve(here, 'stages.json'), 'utf8'))
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

const {tiles,manifestBytes,usedTiles} = hydroSource(source,30)
const win = config.window as [number, number, number, number]
const grid = await tiles.window(win)
tiles.dispose()
const {width, height, heights, bounds} = grid
if (width !== Math.round((bounds[2] - bounds[0]) * 60) || height !== Math.round((bounds[3] - bounds[1]) * 60)) throw Error('Unexpected window ' + bounds)
for (const h of heights) if (h === -32768) throw Error('Missing elevation in window')

const cellOf = (p: BasinPoint) => {
  const i = basinCell(grid, p[0], p[1]); if (i < 0) throw Error('Seed outside window'); return i
}
const chad = cellOf(config.seeds.chad), bodele = cellOf(config.seeds.bodele)
// Minimax ("spill") levels from present Lake Chad with the shared solver: the cells
// with spill < L are exactly those a flood fill over heights < L reaches from it.
const {spill} = spillLevelsI16(heights, width, height, {seeds: [chad], wrapX: false})
const sillM = spill[bodele]
let outletM = 32767, outletCell = -1
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  if (y && x && y < height - 1 && x < width - 1) continue
  const i = y * width + x
  if (spill[i] < outletM) {outletM = spill[i]; outletCell = i}
}
const centre = (i: number) => {
  const x = i % width, y = (i - x) / width
  return [bounds[0] + (x + .5) / 60, bounds[3] - (y + .5) / 60].map(v => +v.toFixed(5))
}
// Walk the minimax path back from the lowest border cell to name the cells at the
// overflow height (the Logone–Mayo Kebbi divide) and the BEG sill.
function pathPeak(target: number, level: number) {
  const n = width * height, best = new Int16Array(n).fill(32767), from = new Int32Array(n).fill(-1)
  const buckets: number[][] = []
  best[chad] = heights[chad]; (buckets[heights[chad] + 32768] ??= []).push(chad)
  for (let b = 0; b < 65536; b++) {
    const q = buckets[b]; if (!q) continue
    while (q.length) {
      const i = q.pop()!; if (best[i] !== b - 32768) continue
      const x = i % width
      for (const j of [i - width, i + width, x ? i - 1 : -1, x < width - 1 ? i + 1 : -1]) {
        if (j < 0 || j >= n) continue
        const v = Math.max(b - 32768, heights[j])
        if (v < best[j]) {best[j] = v; from[j] = i; (buckets[v + 32768] ??= []).push(j)}
      }
    }
  }
  const cells: number[][] = []
  for (let i = target; i >= 0 && i !== chad; i = from[i]) if (heights[i] === level) cells.push(centre(i))
  return cells
}
const sillCells = pathPeak(bodele, sillM), outletCells = pathPeak(outletCell, outletM)
const lat = (y: number) => bounds[3] - (y + .5) / 60
const cellArea = Array.from({length: height}, (_, y) =>
  (Math.sin((bounds[3] - y / 60) * Math.PI / 180) - Math.sin((bounds[3] - (y + 1) / 60) * Math.PI / 180)) * (Math.PI / 180 / 60) * R * R)
const maskArea = (m: Uint8Array) => {let a = 0; for (let i = 0; i < m.length; i++) if (m[i]) a += cellArea[(i / width) | 0]; return a / 1e6}
const lakeBelow = (level: number) => {
  const m = new Uint8Array(width * height); for (let i = 0; i < m.length; i++) m[i] = Number(spill[i] < level); return m
}
const wetBelow = (level: number) => {
  const m = new Uint8Array(width * height); for (let i = 0; i < m.length; i++) m[i] = Number(heights[i] < level); return m
}
const touchesEdge = (m: Uint8Array) => {
  for (let x = 0; x < width; x++) if (m[x] || m[(height - 1) * width + x]) return true
  for (let y = 0; y < height; y++) if (m[y * width] || m[y * width + width - 1]) return true
  return false
}
// basinZones (shared) proves basin separation: it throws when the seeds connect.
function separation(level: number) {
  try {
    const zones = basinZones(grid, wetBelow(level), [config.seeds.chad, config.seeds.bodele])
    const z2 = new Uint8Array(zones.length); for (let i = 0; i < zones.length; i++) z2[i] = Number(zones[i] === 2)
    return {separate: true, bodeleComponentKm2: Math.round(maskArea(z2))}
  } catch (e) {
    if (!/still connected/.test(String(e))) throw e
    return {separate: false}
  }
}

// Vectorise with the shared marching-squares areas on cell-centre nodes. The 0.5
// contour of a 0/1 mask runs midway between cell centres; holes (islands) kept.
function vectorise(mask: Uint8Array): MultiPolygon {
  const values = Float32Array.from(mask)
  const [{geometry}] = contourAreas({width, height, values, bounds: [bounds[0] + 1 / 120, bounds[1] + 1 / 120, bounds[2] - 1 / 120, bounds[3] - 1 / 120]}, [0.5])
  const round = (v: number) => Math.round(v * 1e6) / 1e6
  return {type: 'MultiPolygon', coordinates: geometry.coordinates.map(p => p.map(r => r.map(([x, y]) => [round(x), round(y)])))}
}
const polygonKm2 = (g: MultiPolygon) => {
  // d3 wants clockwise exteriors; GeoJSON (RFC 7946) rings are counter-clockwise.
  const rev = {type: 'MultiPolygon', coordinates: g.coordinates.map(p => p.map(r => [...r].reverse()))} as MultiPolygon
  return geoArea(rev) * R * R / 1e6
}

mkdirSync(resolve(out, 'stages'), {recursive: true}); mkdirSync(work, {recursive: true})
const report: Record<string, unknown>[] = []
const stages = []
for (const s of config.stages) {
  const mask = lakeBelow(s.levelM)
  if (touchesEdge(mask)) throw Error(`${s.id}: water reaches the window edge (overflow below ${s.levelM} m)`)
  if (!mask[chad]) throw Error(`${s.id}: seed dry`)
  const geometry = vectorise(mask)
  const sep = separation(s.levelM)
  if (sep.separate !== s.expectSeparateBasins) throw Error(`${s.id}: basin separation ${sep.separate} != expected`)
  const cellKm2 = maskArea(mask), polyKm2 = polygonKm2(geometry)
  const feature: Feature<MultiPolygon> = {type: 'Feature', properties: {
    stage: s.id, levelM: s.levelM, ageMa: s.ageMa, waterRule: `ETOPO 2022 60″ cells with height < ${s.levelM} m (EGM2008) connected 4-wise to present Lake Chad`,
    kind: 'modern-elevation-constraint-experiment', basins: sep.separate ? 'chad-only' : 'chad+bodele-joined',
  }, geometry}
  const fc: FeatureCollection<MultiPolygon> = {type: 'FeatureCollection', features: [feature]}
  const text = JSON.stringify(fc) + '\n'
  if (text.length >= 4 * 1024 * 1024) throw Error(`${s.id}: file too large ${text.length}`)
  const file = `stages/${s.id}.geojson`
  writeFileSync(resolve(out, file), text)
  const sensitivity: Record<string, number | string> = {}
  for (const d of [-5, -2, 2, 5]) {
    const m = lakeBelow(s.levelM + d)
    sensitivity[String(s.levelM + d)] = touchesEdge(m) ? 'overflows window (outlet reached)' : Math.round(maskArea(m))
  }
  const areaKm2 = Math.round(polyKm2)
  stages.push({id: s.id, labelEn: s.labelEn, labelZh: s.labelZh, levelM: s.levelM, ageMa: s.ageMa,
    levelNote: s.levelNote, ageNote: s.ageNote, areaKm2, file, sha256: sha(text), sources: s.sources})
  report.push({id: s.id, levelM: s.levelM, cellAreaKm2: Math.round(cellKm2), polygonAreaKm2: areaKm2, separation: sep,
    sensitivityKm2: sensitivity, bytes: text.length, polygons: geometry.coordinates.length,
    holes: geometry.coordinates.reduce((a, p) => a + p.length - 1, 0), published: s.publishedArea ?? null})
}

const constraints = {
  bahrElGhazalSillM: sillM, bahrElGhazalSillCell: sillCells.at(-1), overflowM: outletM, overflowCell: outletCells.at(-1),
  cellRule: "Of the cells at the critical height on the minimax path, the one nearest the Lake Chad seed (the first point a rising lake crosses).",
  note: 'Minimax levels from the Lake Chad seed on the 60″ grid. Literature: BEG sill 287 m (Armitage et al. 2015 Introduction) or 288 m (Fig. 1 caption); Mayo Kebbi overflow 325 m.',
}
const index = {
  id: 'megachad-holocene', version: 1,
  nameEn: 'Lake Mega-Chad (Holocene)', nameZh: '全新世巨乍得湖',
  planet: {id: 'earth', radiusM: R, coordinates: 'body-fixed-east-north-degrees', frame: 'present-day geographic coordinates (WGS 84); no plate or isostatic correction'},
  kind: 'modern-elevation-constraint-experiment',
  stages,
  defaultStage: config.defaultStage,
  sourceUrl: config.sourceUrl, credit: config.credit, license: config.license, licenseUrl: config.licenseUrl,
  dem: {name: 'NOAA NCEI ETOPO 2022 v1, 60 arc-second ice surface', doi: 'https://doi.org/10.25921/fd45-gt74', license: 'CC0-1.0',
    verticalDatum: 'EGM2008', grid: 'unresampled 21600 × 10800 cells (hydro tiles of worldoforbcraft.github.io/assets/hydro)',
    hydroManifestSha256: sha(manifestBytes), tiles: usedTiles, requestedWindow: win, cellBounds: bounds, width, height},
  seeds: config.seeds, constraints,
  limitations: config.limitations, references: config.references, candidatesNotUsed: config.candidatesNotUsed,
  verification: 'verification.json', tools: 'tools/paleo/megachad/ (stages.json, build.ts, verify.py)',
}
writeFileSync(resolve(out, 'index.json'), JSON.stringify(index, null, 2) + '\n')
writeFileSync(resolve(work, 'build-report.json'), JSON.stringify({constraints, report}, null, 2) + '\n')
console.log(JSON.stringify({constraints, report}))
