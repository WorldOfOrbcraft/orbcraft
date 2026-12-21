import {packAvailable} from './packAvailable'
const hasPack = packAvailable('paleo/epochs/manifest.json')
import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {chooseEpoch, epochAgeLabel, PALEO_PACK_COVERAGE, type EpochCoverage} from '../../src/paleo/epochChoice'
import {nearestTerrainEpoch, type TerrainEpoch} from '../../src/terrain/epochs'

const manifest = (hasPack ? JSON.parse(readFileSync(resolve(import.meta.dir, '../../public/packs/paleo/epochs/manifest.json'), 'utf8')) : undefined) as {frames: TerrainEpoch[]}
const evo = {series: ['scotese', 'paleomist']} as const
const homo = {series: ['paleomist'], outside: 'fallback'} as const

describe.skipIf(!hasPack)('pack coverage table', () => {
  for (const c of PALEO_PACK_COVERAGE) test(`${c.series} matches the published manifest`, () => {
    const published = manifest.frames.filter(f => f.series === c.series).map(f => f.yearsBP).sort((a, b) => a - b)
    expect([...c.yearsBP]).toEqual(published)
  })
  test('every manifest series is described', () => {
    expect([...new Set(manifest.frames.map(f => f.series))].sort()).toEqual(PALEO_PACK_COVERAGE.map(c => c.series).sort())
  })
})

describe('inside a series', () => {
  test.skipIf(!hasPack)('agrees with nearestTerrainEpoch on every in-window age', () => {
    const ages = [1, 1249, 1250, 1251, 3749, 3750, 10_001, 79_999, 80_000, 5e6, 5e6 + 2_499_999, 5e6 + 2.5e6, 7_500_001, 133e6, 539_999_999, 540e6]
    for (const age of ages) {
      const choice = chooseEpoch(age)
      const series = choice.series
      const expected = nearestTerrainEpoch(manifest.frames, series, age)
      expect(choice.yearsBP).toBe(expected!.yearsBP)
      expect(choice.represents).toBe(true)
    }
  })
  test('an exact frame is silent; a near one is labelled with the distance', () => {
    const exact = chooseEpoch(12_500)
    expect(exact).toMatchObject({kind: 'exact', series: 'paleomist', yearsBP: 12_500, offsetYears: 0})
    expect(exact.notice.zh).toBe('')
    const near = chooseEpoch(13_000)
    expect(near).toMatchObject({kind: 'nearest', series: 'paleomist', yearsBP: 12_500, offsetYears: 500})
    expect(near.notice.zh).toContain('最近的模型帧')
    expect(near.notice.en).toContain('Nearest model frame: 12.5 ka BP')
  })
  test('Ma × 1e6 rounding still hits the frame', () => {
    expect(chooseEpoch(5.1 * 1e6 - 100_000)).toMatchObject({kind: 'exact', yearsBP: 5e6})
    expect(chooseEpoch(66 * 1e6)).toMatchObject({kind: 'nearest', yearsBP: 65e6})
    expect(chooseEpoch(65 * 1e6).kind).toBe('exact')
  })
  test('ties take the younger frame', () => {
    expect(chooseEpoch(1250).yearsBP).toBe(0)
    expect(chooseEpoch(7.5e6).yearsBP).toBe(5e6)
  })
})

describe('Evo order: PALEOMAP first', () => {
  test('0 Ma is the PALEOMAP present baseline', () => {
    const c = chooseEpoch(0, evo)
    expect(c).toMatchObject({kind: 'exact', series: 'scotese', yearsBP: 0})
    expect(c.detail.en).toContain('present baseline')
  })
  test('ice-age ages go to PaleoMIST', () => {
    expect(chooseEpoch(.02 * 1e6, evo)).toMatchObject({kind: 'exact', series: 'paleomist', yearsBP: 20_000})
    expect(chooseEpoch(.08 * 1e6, evo)).toMatchObject({kind: 'exact', series: 'paleomist', yearsBP: 80_000})
  })
  test('80 ka to 5 Ma never poses as a reconstruction', () => {
    for (const age of [80_001, 100_000, 1e6, 2.5e6, 4_999_999]) {
      const c = chooseEpoch(age, evo)
      expect(c.kind).toBe('gap')
      expect(c.represents).toBe(false)
      expect([80_000, 5e6]).toContain(c.yearsBP)
      expect(c.notice.zh).toContain('没有模型帧')
      expect(c.notice.en).toContain('not a reconstruction')
    }
    expect(chooseEpoch(1e6, evo)).toMatchObject({series: 'paleomist', yearsBP: 80_000, offsetYears: 920_000})
    expect(chooseEpoch(4e6, evo)).toMatchObject({series: 'scotese', yearsBP: 5e6, offsetYears: 1e6})
    expect(chooseEpoch(2e6, evo).yearsBP).not.toBe(0) // never the Holocene baseline
  })
  test('the gap can fall back instead', () => {
    expect(chooseEpoch(1e6, {...evo, outside: 'fallback'})).toMatchObject({kind: 'gap', series: 'paleomist', yearsBP: 20_000})
  })
  test('older than the models', () => {
    const c = chooseEpoch(600e6, evo)
    expect(c).toMatchObject({kind: 'beyond', series: 'scotese', yearsBP: 540e6, represents: false})
    expect(c.notice.zh).toContain('超出模型范围')
  })
})

describe('Homo: PaleoMIST only', () => {
  test('inside 80 ka behaves like the old rule', () => {
    expect(chooseEpoch(20_000, homo)).toMatchObject({kind: 'exact', yearsBP: 20_000})
    expect(chooseEpoch(0, homo)).toMatchObject({kind: 'exact', series: 'paleomist', yearsBP: 0})
    expect(chooseEpoch(33_000, homo)).toMatchObject({kind: 'nearest', yearsBP: 32_500})
  })
  test('beyond 80 ka still opens 20 ka and says so', () => {
    for (const age of [80_001, 300_000, 2e6, 7e6]) {
      const c = chooseEpoch(age, homo)
      expect(c).toMatchObject({kind: 'beyond', series: 'paleomist', yearsBP: 20_000, represents: false})
      expect(c.notice.zh).toContain('超出模型范围')
      expect(c.notice.zh).toContain('默认')
    }
  })
  test('missing, NaN and negative ages', () => {
    for (const age of [null, undefined, NaN, -1, Infinity]) {
      const c = chooseEpoch(age as number, homo)
      expect(c).toMatchObject({kind: 'invalid', yearsBP: 20_000, requestedYearsBP: null, offsetYears: null, represents: false})
      expect(c.notice.zh).toContain('年代缺失或无效')
    }
  })
})

describe('guards', () => {
  test('input coverage is not mutated and fallbacks are validated', () => {
    const before = JSON.stringify(PALEO_PACK_COVERAGE)
    chooseEpoch(1e6)
    expect(JSON.stringify(PALEO_PACK_COVERAGE)).toBe(before)
    expect(() => chooseEpoch(1, {series: ['paleomist'], fallback: {series: 'paleomist', yearsBP: 21_000}})).toThrow(RangeError)
    expect(() => chooseEpoch(1, {series: ['nothing']})).toThrow(RangeError)
  })
  test('a custom coverage with only distant frames reports the gap', () => {
    const only: EpochCoverage[] = [{series: 'x', yearsBP: [0, 1000, 5000, 6000], windows: [[0, 1000], [5000, 6000]]}]
    expect(chooseEpoch(2000, {coverage: only, fallback: {series: 'x', yearsBP: 0}})).toMatchObject({kind: 'gap', yearsBP: 1000})
    expect(chooseEpoch(4500, {coverage: only, fallback: {series: 'x', yearsBP: 0}})).toMatchObject({kind: 'gap', yearsBP: 5000})
  })
  test('age labels', () => {
    expect(epochAgeLabel(0, 'en')).toBe('present baseline')
    expect(epochAgeLabel(80_000, 'zh')).toBe('8 万年前')
    expect(epochAgeLabel(2_500, 'zh')).toBe('2,500 年前')
    expect(epochAgeLabel(5e6, 'en')).toBe('5 Ma')
    expect(epochAgeLabel(540e6, 'zh')).toBe('5.4 亿年前')
  })
  test('the nominal-time caveat is always in the detail', () => {
    for (const age of [0, 13_000, 1e6, 600e6, NaN]) {
      const c = chooseEpoch(age)
      expect(c.detail.zh).toContain('名义模型时间')
      expect(c.detail.en).toContain('nominal model time')
    }
  })
})
