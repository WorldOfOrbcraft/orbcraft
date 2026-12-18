/** Match a place and an age to the regional atlas views that actually cover both: the SLW140 shelf
 * windows (land bridges, straits, gulfs) and the registered palaeolake histories. Pure and data-free,
 * so a map can call it on every render before the atlas loads.
 *
 * Coordinates are present-day body-fixed degrees, east-positive longitude, north-positive latitude.
 * Ages are years before present. A region is a rectangular coverage window, not an outline: a point
 * inside it is inside the mapped area, not necessarily on the shore, on land or under water.
 * The tables below repeat only ids, windows, names and stage ages. tests/unit/paleo-region-choice.spec.ts
 * compares them with the published pack so a changed pack fails there instead of drifting. */
import {epochAgeLabel, type EpochText} from './epochChoice'
import type {AtlasMode} from './destinations'
import {shelfYearsBP} from './shelfAges'

/** How a stage was made. Keep the distinction visible to readers. */
export type AtlasRegionBasis =
  /** A sea-level reconstruction classified on a grid (SLW140). */
  | 'reconstruction'
  /** Mapped extents compiled from dated shorelines and ice margins (GSC Open File 1574). */
  | 'mapped'
  /** A surveyed palaeoshoreline. */
  | 'observed'
  /** A physical model reconstruction (rebound model). */
  | 'model'
  /** Present-day relief flooded to a cited level. Not a reconstruction of the past surface. */
  | 'experiment'
  /** A dated present-day reference, not a palaeo stage. */
  | 'modern-reference'

export interface AtlasRegionStage {
  /** Stage id in the lake history. Absent for shelf frames, which are opened by `yearsBP`. */
  readonly id?: string
  /** Own age or age range in years BP, young first. Null: the pack gives this stage no age. */
  readonly ageBP: readonly [number, number] | null
  /** Ages for which this stage may be offered. Defaults to `ageBP`. */
  readonly window?: readonly [number, number]
  readonly basis: AtlasRegionBasis
  /** Short entry text. Omitted for shelf frames, whose label is the age. */
  readonly label?: EpochText
}

export interface AtlasRegionCoverage {
  /** Explorer mode, passed through to `series`. */
  readonly series: AtlasMode
  /** Shelf region id, passed through to `region`. */
  readonly region?: string
  readonly name: EpochText
  /** [west, south, east, north] in degrees. East may exceed 180 for a window across the antimeridian. */
  readonly bounds: readonly [number, number, number, number]
  readonly stages: readonly AtlasRegionStage[]
  /** Where the bounds come from, for maintainers. */
  readonly boundsNote?: string
}

const SHELF_FRAMES: readonly AtlasRegionStage[] = [...shelfYearsBP].reverse().map(t => {
  return {ageBP: [t, t], window: [Math.max(0, t - 250), Math.min(shelfYearsBP[0], t + 250)], basis: 'reconstruction'} as const
})
const shelf = (region: string, zh: string, en: string, bounds: AtlasRegionCoverage['bounds']): AtlasRegionCoverage =>
  ({series: 'shelves', region, name: {zh, en}, bounds, stages: SHELF_FRAMES})

/** Neighbouring time slices split the gap between them at its midpoint. The outer slices are not
 * extended: nothing is offered before the oldest or after the youngest mapped extent. */
function slices(series: AtlasMode, list: readonly {id: string; ageBP: readonly [number, number]; label: EpochText}[], basis: AtlasRegionBasis) {
  const sorted = [...list].sort((a, b) => a.ageBP[0] - b.ageBP[0])
  return sorted.map((s, i): AtlasRegionStage => {
    const prev = sorted[i - 1], next = sorted[i + 1]
    const young = prev ? (prev.ageBP[1] + s.ageBP[0]) / 2 : s.ageBP[0]
    const old = next ? (s.ageBP[1] + next.ageBP[0]) / 2 : s.ageBP[1]
    if (!(young <= s.ageBP[0] && old >= s.ageBP[1])) throw RangeError('Overlapping time slices in ' + series)
    return {id: s.id, ageBP: s.ageBP, window: [young, old], basis, label: s.label}
  })
}
const ka = (y: number) => String(y / 1000)
const agassiz = (id: string, young: number, old: number, zh: string, en: string) => ({id, ageBP: [young, old] as const,
  label: {zh: `${zh} · 距今 ${young === old ? ka(young) : ka(young) + '–' + ka(old)} 千年`, en: `${en} · ${young === old ? ka(young) : ka(young) + '–' + ka(old)} cal ka BP`}})
const A = ['阿加西湖', 'Lake Agassiz'] as const, AB = ['阿加西湖＋巴洛—奥吉布韦湖', 'Agassiz + Barlow–Ojibway'] as const,
  AO = ['阿加西—奥吉布韦湖', 'Agassiz–Ojibway'] as const

/** The published regional views. Order is not significant; matches are ranked by window size. */
export const PALEO_REGION_COVERAGE: readonly AtlasRegionCoverage[] = [
  shelf('doggerland', '多格兰 · 北海', 'Doggerland · North Sea', [-6, 49, 11, 59]),
  shelf('beringia', '白令陆桥', 'Bering land bridge', [158, 52, 211, 74]),
  shelf('sunda', '巽他陆棚 · 爪哇海', 'Sunda Shelf · Java Sea', [94, -11, 121, 10]),
  shelf('sahul', '萨胡尔 · 托雷斯海峡', 'Sahul · Torres Strait', [126, -21, 155, 1]),
  shelf('bass', '巴斯海峡 · 塔斯马尼亚', 'Bass Strait · Tasmania', [140, -45, 151, -35]),
  shelf('yellow-sea', '黄海与渤海', 'Yellow Sea · Bohai', [116, 29, 128, 42]),
  shelf('taiwan', '台湾海峡', 'Taiwan Strait', [114, 20, 125, 29]),
  shelf('sundaland-north', '泰国湾与马六甲海峡', 'Gulf of Thailand · Malacca Strait', [95, -2, 111, 15]),
  shelf('japan', '宗谷海峡与津轻海峡', 'Sōya and Tsugaru straits', [135, 37, 150, 50]),
  shelf('persian-gulf', '波斯湾与霍尔木兹海峡', 'Persian Gulf · Hormuz', [46, 22, 58, 32]),
  shelf('red-sea', '红海南口 · 曼德海峡', 'Red Sea · Bab el-Mandeb', [37, 9, 49, 18]),
  shelf('adriatic', '亚得里亚海 · 波河平原', 'Adriatic · Po Plain', [11, 40, 20, 47]),
  shelf('aegean', '爱琴海 · 基克拉泽斯', 'Aegean · Cyclades', [20, 34, 30, 42]),
  shelf('agulhas', '南非 · 厄加勒斯浅滩', 'South Africa · Agulhas Bank', [16, -38, 29, -31]),
  shelf('florida', '佛罗里达海台与巴哈马', 'Florida Platform · Bahamas', [-88, 22, -74, 32]),
  shelf('patagonia', '巴塔哥尼亚陆棚', 'Patagonian Shelf', [-72, -57, -54, -43]),
  shelf('grand-banks', '纽芬兰大浅滩', 'Grand Banks · Newfoundland', [-62, 42, -45, 53]),
  shelf('english-channel', '英吉利海峡', 'English Channel', [-6, 47, 4, 53]),
  shelf('caribbean', '加勒比海 · 大安的列斯', 'Caribbean · Greater Antilles', [-86, 16, -64, 24]),
  shelf('india', '保克海峡与斯里兰卡', 'Palk Strait · Sri Lanka', [76, 5, 84, 13]),
  {series: 'bonneville', name: {zh: '博纳维尔湖', en: 'Lake Bonneville'}, bounds: [-114.5, 37.76, -111.31, 42.7],
    boundsNote: 'index.json view.bounds: highstand outline bbox plus 0.15°',
    stages: [
      // The source rounds the maximum to the nearest ka.
      {id: 'bonneville-highstand', ageBP: [18_000, 18_000], window: [17_500, 18_500], basis: 'observed',
        label: {zh: '博纳维尔湖 · 最高湖面', en: 'Lake Bonneville · highstand'}},
      // The rebound-model curve holds the Provo plateau from 15.6 to 14.5 ka; 15 ka is its time slice.
      {id: 'provo-stage', ageBP: [15_000, 15_000], window: [14_500, 15_600], basis: 'model',
        label: {zh: '博纳维尔湖 · 普罗沃阶段', en: 'Lake Bonneville · Provo stage'}},
      {id: 'great-salt-lake-2016', ageBP: [0, 0], basis: 'modern-reference',
        label: {zh: '大盐湖 · 2016 年现代对照', en: 'Great Salt Lake · 2016 reference'}},
    ]},
  {series: 'megachad', name: {zh: '巨乍得湖', en: 'Lake Mega-Chad'}, bounds: [11.6, 10.25, 19.6, 18.3],
    boundsNote: 'stages/highstand-325m.geojson outline bbox (the largest stage), widened to 0.05°',
    stages: [
      // The pack leaves these two without a single age (an interval of beach ridges, the past millennium).
      {id: 'highstand-325m', ageBP: null, basis: 'experiment', label: {zh: '巨乍得湖 · 325 米实验', en: 'Mega-Chad · 325 m experiment'}},
      // OSL sample CH46, 6.0 ± 0.3 ka.
      {id: 'brief-fall-308m', ageBP: [6_000, 6_000], window: [5_700, 6_300], basis: 'experiment',
        label: {zh: '巨乍得湖 · 308 米回落实验', en: 'Mega-Chad · 308 m fall experiment'}},
      {id: 'chad-alone-286m', ageBP: null, basis: 'experiment', label: {zh: '乍得湖 · 286 米实验', en: 'Lake Chad · 286 m experiment'}},
    ]},
  {series: 'agassiz', name: {zh: '阿加西—奥吉布韦冰湖', en: 'Agassiz–Ojibway'}, bounds: [-109.416, 45.892, -73.891, 59.835],
    boundsNote: 'index.json bbox: union of all mapped slices',
    stages: slices('agassiz', [
      agassiz('c14-12-0ka', 14_100, 14_100, ...A), agassiz('c14-11-5ka', 13_450, 13_450, ...A), agassiz('c14-11-0ka', 13_000, 13_000, ...A),
      agassiz('c14-10-5ka', 12_650, 12_750, ...A), agassiz('c14-10-25ka', 11_950, 12_050, ...A), agassiz('c14-10-0ka', 11_350, 11_550, ...A),
      agassiz('c14-9-6ka', 10_950, 11_050, ...A), agassiz('c14-9-5ka', 10_700, 10_750, ...AB), agassiz('c14-9-0ka', 10_200, 10_200, ...AB),
      agassiz('c14-8-5ka', 9_500, 9_500, ...AB), agassiz('c14-8-0ka', 8_980, 8_980, ...AO), agassiz('c14-7-8ka', 8_600, 8_600, ...AO),
      agassiz('c14-7-7ka', 8_450, 8_450, ...AO),
    ], 'mapped')},
]

export type AtlasRegionFit =
  /** The age lies in the stage's own age or range. */
  | 'exact'
  /** The age lies in the stage's window, `offsetYears` from its own age. */
  | 'nearest'
  /** The place is in the region but the pack gives the stage no age. Only with `includeUndated`. */
  | 'undated'

export interface AtlasRegionChoice {
  /** Spread into PaleoButton or openPaleoExplorer. `stage` names a lake stage. */
  open: {series: AtlasMode; region?: string; stage?: string; yearsBP?: number}
  series: AtlasMode
  region?: string
  stage?: string
  /** The stage's own age or range, young first; null when undated. Never the host's age. */
  stageAgeBP: readonly [number, number] | null
  requestedYearsBP: number
  offsetYears: number | null
  fit: AtlasRegionFit
  basis: AtlasRegionBasis
  bounds: readonly [number, number, number, number]
  /** Index of the query (place) that matched, in the order given. */
  query: number
  /** Short entry text, e.g. "白令陆桥 · 2 万年前". */
  label: EpochText
  /** One short line: what kind of stage this is and how far from the age. */
  notice: EpochText
  /** Longer text for a tooltip. */
  detail: EpochText
}

export interface AtlasRegionOptions {
  /** Eligible explorer series. Default: all in `coverage`. */
  series?: readonly AtlasMode[]
  /** Also return undated stages when no dated stage of that region fits. Default false. */
  includeUndated?: boolean
  /** Also return dated present-day references (age 0 only). Default true. */
  includeModern?: boolean
  /** Maximum results. Default 2. */
  limit?: number
  coverage?: readonly AtlasRegionCoverage[]
}

export interface AtlasRegionQuery {
  /** [longitude, latitude] in degrees. */
  position: readonly [number, number]
  yearsBP: number
}

/** True when the point lies in [west, east] × [south, north], east possibly past 180°. */
export function inAtlasBounds([lon, lat]: readonly [number, number], [w, s, e, n]: readonly [number, number, number, number]) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < s || lat > n) return false
  const x = w + ((((lon - w) % 360) + 360) % 360)
  return x <= e
}

const basisText: Record<AtlasRegionBasis, EpochText> = {
  reconstruction: {zh: '海平面重建', en: 'Sea-level reconstruction'},
  mapped: {zh: '图幅范围重建', en: 'Mapped extent'},
  observed: {zh: '实测古岸线', en: 'Surveyed palaeoshore'},
  model: {zh: '模型重建', en: 'Model reconstruction'},
  experiment: {zh: '现代地形水位实验', en: 'Modern relief experiment'},
  'modern-reference': {zh: '现代对照', en: 'Modern reference'},
}
const yearSpan = (n: number, zh: boolean) => zh ? (n < 1e4 ? `${Math.round(n)} 年` : `${Number((n / 1e4).toPrecision(4))} 万年`) : `${Number((n / 1e3).toPrecision(4))} ka`
const area = ([w, s, e, n]: readonly number[]) => (e - w) * (n - s) * Math.cos(((s + n) / 2) * Math.PI / 180)

function fitStage(c: AtlasRegionCoverage, age: number, includeUndated: boolean, includeModern: boolean) {
  let best: {stage: AtlasRegionStage; offset: number} | undefined
  for (const stage of c.stages) {
    if (!stage.ageBP || (!includeModern && stage.basis === 'modern-reference')) continue
    const [a, b] = stage.window ?? stage.ageBP
    if (age < a - .5 || age > b + .5) continue
    const offset = age < stage.ageBP[0] ? stage.ageBP[0] - age : age > stage.ageBP[1] ? age - stage.ageBP[1] : 0
    // Ties on a shared window edge go to the younger stage, as chooseEpoch and the explorer do.
    if (!best || offset < best.offset - 1e-9 || (Math.abs(offset - best.offset) <= 1e-9 && stage.ageBP[0] < best.stage.ageBP![0]))
      best = {stage, offset}
  }
  if (best) return {stage: best.stage, offset: best.offset as number | null, fit: (best.offset <= .5 ? 'exact' : 'nearest') as AtlasRegionFit}
  if (!includeUndated) return undefined
  const undated = c.stages.find(s => !s.ageBP)
  return undated && {stage: undated, offset: null, fit: 'undated' as AtlasRegionFit}
}

/** Regional atlas views for several places at one age, best first. Earlier queries win (pass the
 * selected site before the map centre); within a query the smaller window wins. A region appears once. */
export function chooseAtlasRegions(queries: readonly AtlasRegionQuery[], options: AtlasRegionOptions = {}): AtlasRegionChoice[] {
  const all = options.coverage ?? PALEO_REGION_COVERAGE
  const allowed = options.series?.length ? new Set<string>(options.series) : undefined
  const limit = options.limit ?? 2
  const out: AtlasRegionChoice[] = [], seen = new Set<string>()
  queries.forEach((q, query) => {
    const age = q.yearsBP
    if (typeof age !== 'number' || !Number.isFinite(age) || age < 0) return
    const hits = all.filter(c => (!allowed || allowed.has(c.series)) && inAtlasBounds(q.position, c.bounds))
      .sort((x, y) => area(x.bounds) - area(y.bounds))
    for (const c of hits) {
      const key = c.series + '/' + (c.region ?? '')
      if (seen.has(key)) continue
      const hit = fitStage(c, age, !!options.includeUndated, options.includeModern ?? true)
      if (!hit) continue
      seen.add(key)
      out.push(describe(c, hit.stage, hit.fit, hit.offset, age, query))
    }
  })
  return out.slice(0, Math.max(0, limit))
}

/** Regional atlas views for one place and age, best first. */
export const chooseAtlasRegion = (position: readonly [number, number], yearsBP: number, options?: AtlasRegionOptions) =>
  chooseAtlasRegions([{position, yearsBP}], options)

function describe(c: AtlasRegionCoverage, stage: AtlasRegionStage, fit: AtlasRegionFit, offset: number | null,
    age: number, query: number): AtlasRegionChoice {
  const frameYears = c.region && stage.ageBP ? stage.ageBP[0] : undefined
  const when = (zh: boolean) => stage.label ? stage.label[zh ? 'zh' : 'en'] : c.name[zh ? 'zh' : 'en'] + ' · ' + epochAgeLabel(frameYears ?? 0, zh ? 'zh' : 'en')
  const text = (zh: boolean) => {
    const kind = basisText[stage.basis][zh ? 'zh' : 'en']
    if (fit === 'undated') return zh ? `${kind}，未定年，不对应所选年代` : `${kind}, undated; not tied to the selected age`
    if (fit === 'nearest') return zh ? `${kind}，与所选年代相差 ${yearSpan(offset!, true)}` : `${kind}, ${yearSpan(offset!, false)} from the selected age`
    return kind
  }
  const caveat: EpochText = {
    zh: '区域为图集覆盖的矩形范围，不表示地点在古岸线上或水中。图集独立打开，不改动地图年代、遗址或路线。',
    en: 'The region is the atlas window, not an outline: being inside it does not place a site on the old shore or in the water. The atlas opens separately and leaves the map age, sites and routes unchanged.',
  }
  const open: AtlasRegionChoice['open'] = {series: c.series}
  if (c.region) open.region = c.region
  if (stage.id) open.stage = stage.id
  if (frameYears !== undefined) open.yearsBP = frameYears
  return {open, series: c.series, region: c.region, stage: stage.id, stageAgeBP: stage.ageBP, requestedYearsBP: age,
    offsetYears: offset, fit, basis: stage.basis, bounds: c.bounds, query,
    label: {zh: when(true), en: when(false)}, notice: {zh: text(true), en: text(false)},
    detail: {zh: `${when(true)}。${text(true)}。${caveat.zh}`, en: `${when(false)}. ${text(false)}. ${caveat.en}`}}
}
