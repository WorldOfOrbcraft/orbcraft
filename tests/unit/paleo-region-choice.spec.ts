import {packAvailable} from './packAvailable'
const hasPack = packAvailable('paleo/shelves/manifest.json')
import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {chooseAtlasRegion, chooseAtlasRegions, inAtlasBounds, PALEO_REGION_COVERAGE} from '../../src/paleo/regionChoice'

const pack = (file: string) => JSON.parse(readFileSync(resolve(import.meta.dir, '../../public/packs/paleo', file), 'utf8'))
const shelves = (hasPack ? pack('shelves/manifest.json') : undefined) as {yearsBP: number[]; regions: {id: string; zh: string; en: string; bounds: number[]; focus: [number, number]}[]}
const lake = (series: string) => PALEO_REGION_COVERAGE.find(c => c.series === series)!
type Stage = {id: string; ageMa: number | null; ageRangeBP?: [number, number]; kind?: string}

function outlineBounds(file: string) {
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  JSON.stringify(pack(file), (_, v) => {
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number') b.splice(0, 4, Math.min(b[0], v[0]), Math.min(b[1], v[1]), Math.max(b[2], v[0]), Math.max(b[3], v[1]))
    return v
  })
  return b
}

describe.skipIf(!hasPack)('coverage table matches the published pack', () => {
  test('all 20 shelf regions, their windows and names', () => {
    const table = PALEO_REGION_COVERAGE.filter(c => c.series === 'shelves')
    expect(table.map(c => c.region).sort()).toEqual(shelves.regions.map(r => r.id).sort())
    expect(table).toHaveLength(20)
    for (const r of shelves.regions) {
      const c = table.find(c => c.region === r.id)!
      expect([...c.bounds]).toEqual(r.bounds)
      expect(c.name).toEqual({zh: r.zh, en: r.en})
      // The region's own focus point opens that region.
      const at = chooseAtlasRegion(r.focus, 20_000, {limit: 20})
      expect(at.some(x => x.region === r.id)).toBe(true)
    }
  })
  test('shelf frames are the manifest frames, 0 to 26 ka every 500 years', () => {
    const frames = lake('shelves').stages.map(s => s.ageBP![0])
    expect(frames).toEqual([...shelves.yearsBP].sort((a, b) => a - b))
    expect(frames.every((t, i) => !i || t - frames[i - 1] === 500)).toBe(true)
  })
  test('Bonneville bounds and stage ages', () => {
    const m = pack('bonneville/index.json') as {view: {bounds: number[]}; stages: Stage[]}
    const c = lake('bonneville')
    expect([...c.bounds]).toEqual(m.view.bounds)
    expect(c.stages.map(s => s.id)).toEqual(m.stages.map(s => s.id))
    for (const s of c.stages) expect(s.ageBP![0]).toBe(Math.round(m.stages.find(x => x.id === s.id)!.ageMa! * 1e6))
    expect(c.stages.map(s => s.basis)).toEqual(['observed', 'model', 'modern-reference'])
    expect(m.stages.map(s => s.kind)).toEqual(['observed-outline', 'model-reconstruction', 'modern-reference'])
  })
  test('Mega-Chad: experiment, ages only where the pack has one, bounds hold the largest outline', () => {
    const m = pack('megachad/index.json') as {kind: string; stages: Stage[]}
    const c = lake('megachad')
    expect(m.kind).toBe('modern-elevation-constraint-experiment')
    expect(c.stages.every(s => s.basis === 'experiment')).toBe(true)
    expect(c.stages.map(s => s.id)).toEqual(m.stages.map(s => s.id))
    for (const s of c.stages) {
      const ageMa = m.stages.find(x => x.id === s.id)!.ageMa
      expect(s.ageBP === null).toBe(ageMa === null)
      if (s.ageBP) expect(s.ageBP[0]).toBe(Math.round(ageMa! * 1e6))
    }
    const [w, s, e, n] = outlineBounds('megachad/stages/highstand-325m.geojson'), b = c.bounds
    expect(b[0] <= w && b[1] <= s && b[2] >= e && b[3] >= n).toBe(true)
    expect(Math.max(w - b[0], s - b[1], b[2] - e, b[3] - n)).toBeLessThan(.05)
  })
  test('Agassiz bounds, slice ids and ranges; windows tile the record without gaps or extension', () => {
    const m = pack('agassiz/index.json') as {bbox: number[]; stages: Stage[]}
    const c = lake('agassiz')
    expect([...c.bounds]).toEqual(m.bbox)
    expect(c.stages.map(s => s.id).sort()).toEqual(m.stages.map(s => s.id).sort())
    for (const s of c.stages) expect([...s.ageBP!]).toEqual(m.stages.find(x => x.id === s.id)!.ageRangeBP!)
    const w = c.stages.map(s => s.window!)
    expect(w[0][0]).toBe(8_450)
    expect(w.at(-1)![1]).toBe(14_100)
    for (let i = 1; i < w.length; i++) expect(w[i][0]).toBe(w[i - 1][1])
  })
})

describe('matching', () => {
  test('Beringia across the antimeridian, both sides', () => {
    for (const position of [[-168, 65], [172, 64], [180, 66], [-180, 66], [-149, 70]] as [number, number][]) {
      const [hit] = chooseAtlasRegion(position, 20_000)
      expect(hit).toMatchObject({series: 'shelves', region: 'beringia', fit: 'exact', basis: 'reconstruction',
        open: {series: 'shelves', region: 'beringia', yearsBP: 20_000}})
    }
    expect(chooseAtlasRegion([-148, 70], 20_000)).toEqual([])
    expect(inAtlasBounds([-149, 70], [158, 52, 211, 74])).toBe(true)
    expect(inAtlasBounds([157.9, 60], [158, 52, 211, 74])).toBe(false)
  })
  test('one time slice per half step, no skipped frame, agrees with the explorer index', () => {
    let previous = -1
    for (let age = 0; age <= 26_000; age += 50) {
      const [hit] = chooseAtlasRegion([2, 54], age)
      const frame = hit.open.yearsBP!
      // The explorer opens index round((26000 - yearsBP) / 500).
      const index = Math.round((26_000 - age) / 500)
      expect(26_000 - index * 500).toBe(frame)
      if (hasPack) expect(shelves.yearsBP[index]).toBe(frame)
      expect(Math.abs(frame - age)).toBeLessThanOrEqual(250)
      if (previous >= 0) expect([previous, previous + 500]).toContain(frame)
      previous = frame
      expect(hit.fit).toBe(frame === age ? 'exact' : 'nearest')
    }
    expect(chooseAtlasRegion([2, 54], 20_250)[0].open.yearsBP).toBe(20_000)
    expect(chooseAtlasRegion([2, 54], 20_251)[0].open.yearsBP).toBe(20_500)
  })
  test('age bounds: nothing beyond 26 ka, invalid ages, out-of-range latitude', () => {
    expect(chooseAtlasRegion([2, 54], 26_000)[0].open.yearsBP).toBe(26_000)
    expect(chooseAtlasRegion([2, 54], 26_001)).toEqual([])
    expect(chooseAtlasRegion([2, 54], 60_000)).toEqual([])
    for (const bad of [-1, NaN, Infinity]) expect(chooseAtlasRegion([2, 54], bad)).toEqual([])
    expect(chooseAtlasRegion([NaN, 54], 20_000)).toEqual([])
    expect(chooseAtlasRegion([0, 0], 20_000)).toEqual([])
  })
  test('the smaller window first, at most two', () => {
    const hits = chooseAtlasRegion([-1, 50.3], 12_000)
    expect(hits.map(h => h.region)).toEqual(['english-channel', 'doggerland'])
    expect(chooseAtlasRegion([-1, 50.3], 12_000, {limit: 1})).toHaveLength(1)
  })
  test('Bonneville: highstand, Provo plateau, no stage in between, modern reference only at 0', () => {
    const at = (age: number) => chooseAtlasRegion([-112.9, 40.5], age)
    expect(at(18_000)[0]).toMatchObject({series: 'bonneville', stage: 'bonneville-highstand', fit: 'exact', basis: 'observed',
      open: {series: 'bonneville', stage: 'bonneville-highstand'}})
    expect(at(18_000)[0].open.yearsBP).toBeUndefined()
    expect(at(17_600)[0]).toMatchObject({stage: 'bonneville-highstand', fit: 'nearest', offsetYears: 400})
    expect(at(15_400)[0]).toMatchObject({stage: 'provo-stage', basis: 'model', offsetYears: 400})
    expect(at(16_500)).toEqual([])
    expect(at(14_000)).toEqual([])
    expect(at(0)[0]).toMatchObject({stage: 'great-salt-lake-2016', basis: 'modern-reference'})
    expect(chooseAtlasRegion([-112.9, 40.5], 0, {includeModern: false})).toEqual([])
  })
  test('Mega-Chad: only the OSL-dated stage, labelled as an experiment; undated stages only on request', () => {
    const [hit] = chooseAtlasRegion([15.6, 14.3], 6_200)
    expect(hit).toMatchObject({series: 'megachad', stage: 'brief-fall-308m', basis: 'experiment', fit: 'nearest', offsetYears: 200})
    expect(hit.notice.zh).toContain('现代地形水位实验')
    expect(chooseAtlasRegion([15.6, 14.3], 9_000)).toEqual([])
    const undated = chooseAtlasRegion([15.6, 14.3], 9_000, {includeUndated: true})
    expect(undated[0]).toMatchObject({stage: 'highstand-325m', fit: 'undated', offsetYears: null, stageAgeBP: null})
    expect(undated[0].notice.zh).toContain('未定年')
  })
  test('Agassiz: range slices are exact inside, nearest by edge, nothing outside the record', () => {
    const at = (age: number) => chooseAtlasRegions([{position: [-95.54, 53.91], yearsBP: age}])[0]
    expect(at(12_700)).toMatchObject({stage: 'c14-10-5ka', fit: 'exact', offsetYears: 0, basis: 'mapped'})
    expect(at(12_800)).toMatchObject({stage: 'c14-10-5ka', fit: 'nearest', offsetYears: 50})
    expect(at(8_450)).toMatchObject({stage: 'c14-7-7ka', fit: 'exact'})
    expect(at(8_449)).toBeUndefined()
    expect(at(14_101)).toBeUndefined()
    expect(at(14_100).label.zh).toBe('阿加西湖 · 距今 14.1 千年')
  })
  test('earlier queries win and a region is listed once', () => {
    const hits = chooseAtlasRegions([{position: [-168, 65], yearsBP: 20_000}, {position: [-112.9, 40.5], yearsBP: 18_000},
      {position: [172, 64], yearsBP: 20_000}], {limit: 5})
    expect(hits.map(h => [h.query, h.series])).toEqual([[0, 'shelves'], [1, 'bonneville']])
    expect(chooseAtlasRegions([{position: [-168, 65], yearsBP: 20_000}], {series: ['bonneville']})).toEqual([])
  })
  test('pure: no input mutated, coverage untouched', () => {
    const position = Object.freeze([-168, 65] as [number, number]), before = JSON.stringify(PALEO_REGION_COVERAGE)
    const [hit] = chooseAtlasRegion(position, 20_000)
    hit.open.yearsBP = 1
    expect(JSON.stringify(PALEO_REGION_COVERAGE)).toBe(before)
    expect(chooseAtlasRegion(position, 20_000)[0].open.yearsBP).toBe(20_000)
  })
})
