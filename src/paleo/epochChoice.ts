/** Choose which atlas frame a host should open for a requested age, and say plainly how well it fits.
 * Pure: no imports and no data access, so a map can call it without loading the atlas.
 *
 * Ages are nominal model times in years before present. A frame is a model snapshot, not the
 * dated moment of a fossil, site or route. This module never alters those host records. */

export interface EpochCoverage {
  readonly series: string
  /** Ascending frame times in years BP. */
  readonly yearsBP: readonly number[]
  /** Closed intervals in which the nearest frame may stand in for the requested age. A frame
   * outside every window is an isolated baseline and only answers its own age. */
  readonly windows: readonly (readonly [number, number])[]
  /** Short model name for the long text. */
  readonly name?: string
}

const grid = (from: number, to: number, step: number) =>
  Array.from({length: Math.round((to - from) / step) + 1}, (_, i) => from + i * step)

/** The published paleo pack. tests/unit/paleo-epoch-choice.spec.ts compares this table with
 * public/packs/paleo/epochs/manifest.json, so a changed pack fails there instead of drifting.
 * PaleoMIST has 2.5 ka frames from 0 to 80 ka. PALEOMAP has a Holocene baseline at 0 and 5 Ma
 * frames from 5 to 540 Ma. Nothing models 80 ka to 5 Ma. */
export const PALEO_PACK_COVERAGE: readonly EpochCoverage[] = [
  {series: 'paleomist', name: 'PaleoMIST 1.0', yearsBP: grid(0, 80_000, 2_500), windows: [[0, 80_000]]},
  {series: 'scotese', name: 'PALEOMAP PaleoDEM', yearsBP: [0, ...grid(5e6, 540e6, 5e6)], windows: [[0, 0], [5e6, 540e6]]},
]

export type EpochChoiceKind =
  /** A frame at the requested age. */
  | 'exact'
  /** Inside a series, the closest frame; `offsetYears` says how far. */
  | 'nearest'
  /** Between two series: nothing models this age. The edge frame is not a reconstruction of it. */
  | 'gap'
  /** Outside what the eligible models cover (older than the oldest frame, or younger than every window). */
  | 'beyond'
  /** Missing, non-finite or negative age. The default frame is shown instead. */
  | 'invalid'

export interface EpochChoiceOptions {
  /** Eligible series in order of preference. At an age several of them cover, the first wins:
   * ['scotese', 'paleomist'] opens PALEOMAP at 0. Default: every series in `coverage`. */
  series?: readonly string[]
  /** Default frame for invalid ages and for `outside: 'fallback'`. Default: PaleoMIST 20 ka when
   * eligible, else the first eligible series' youngest frame. */
  fallback?: {series: string; yearsBP: number}
  /** Where to look when the age is in a gap or beyond the models. 'edge' opens the nearest edge frame
   * and labels it; 'fallback' opens `fallback`. */
  outside?: 'edge' | 'fallback'
  coverage?: readonly EpochCoverage[]
}

export interface EpochText {zh: string; en: string}
export interface EpochChoice {
  kind: EpochChoiceKind
  /** Pass these two to the atlas explorer's `series` and `yearsBP`. `yearsBP` is a frame time. */
  series: string
  yearsBP: number
  /** The age asked for, or null when it was missing or invalid. */
  requestedYearsBP: number | null
  /** |frame − requested|. Null for an invalid age. */
  offsetYears: number | null
  /** True when the frame can stand for the requested time within its series (exact or nearest). */
  represents: boolean
  /** One short line for the UI. Empty for an exact frame. */
  notice: EpochText
  /** Longer text for a tooltip or description: frame, offset and the nominal-time caveat. */
  detail: EpochText
}

const round = (n: number) => Number(n.toPrecision(6))

/** "8 万年前", "20 ka", "5 Ma", "现代". Names a nominal model time, not an event date. */
export function epochAgeLabel(yearsBP: number, lang: 'zh' | 'en') {
  const n = Math.abs(yearsBP), zh = lang === 'zh'
  if (n === 0) return zh ? '现代基准' : 'present baseline'
  if (zh) return n < 1e4 ? `${round(n).toLocaleString('en-US')} 年前` : n < 1e8 ? `${round(n / 1e4)} 万年前` : `${round(n / 1e8)} 亿年前`
  return n < 1e6 ? `${round(n / 1e3)} ka BP` : `${round(n / 1e6)} Ma`
}
const span = (n: number, lang: 'zh' | 'en') => {
  const a = Math.abs(n), zh = lang === 'zh'
  if (zh) return a < 1e4 ? `${round(a)} 年` : a < 1e8 ? `${round(a / 1e4)} 万年` : `${round(a / 1e8)} 亿年`
  return a < 1e3 ? `${round(a)} yr` : a < 1e6 ? `${round(a / 1e3)} ka` : `${round(a / 1e6)} Ma`
}

const EXACT_TOLERANCE_YEARS = .5 // Absorbs Ma × 1e6 rounding; model ages are not that precise.

/** Resolve an age to an atlas frame. Nothing is silently stretched: a frame farther than the series
 * covers, or across the gap between series, comes back as 'gap', 'beyond' or 'invalid' with text. */
export function chooseEpoch(requestedYearsBP: number | null | undefined, options: EpochChoiceOptions = {}): EpochChoice {
  const all = options.coverage ?? PALEO_PACK_COVERAGE
  const named = options.series?.length ? options.series : all.map(c => c.series)
  const eligible = named.map(id => all.find(c => c.series === id)).filter((c): c is EpochCoverage => !!c && c.yearsBP.length > 0)
  if (!eligible.length) throw new RangeError('No atlas series eligible for the epoch choice')
  const nameOf = (series: string) => eligible.find(c => c.series === series)?.name ?? series
  const fallback = options.fallback ?? (eligible.some(c => c.series === 'paleomist')
    ? {series: 'paleomist', yearsBP: 20_000} : {series: eligible[0].series, yearsBP: eligible[0].yearsBP[0]})
  const fallbackCoverage = eligible.find(c => c.series === fallback.series)
  if (!fallbackCoverage || !fallbackCoverage.yearsBP.includes(fallback.yearsBP))
    throw new RangeError('The fallback must name an existing frame of an eligible series')

  const caveat: EpochText = {
    zh: '图集按名义模型时间取帧，不等同于所选化石、遗址或路线的史实年代；它们仍留在主图上。',
    en: 'The atlas picks frames by nominal model time, not the dated history of a selected fossil, site or route. Those stay on the main map.',
  }
  const make = (kind: EpochChoiceKind, series: string, yearsBP: number, requested: number | null,
      notice: EpochText, lead: EpochText): EpochChoice => {
    const frame: EpochText = {zh: `${nameOf(series)} · ${epochAgeLabel(yearsBP, 'zh')}。`, en: `${nameOf(series)} · ${epochAgeLabel(yearsBP, 'en')}. `}
    return {kind, series, yearsBP, requestedYearsBP: requested, represents: kind === 'exact' || kind === 'nearest',
      offsetYears: requested === null ? null : Math.abs(yearsBP - requested), notice,
      detail: {zh: lead.zh + frame.zh + caveat.zh, en: lead.en + frame.en + caveat.en}}
  }
  const none: EpochText = {zh: '', en: ''}
  const fall = (kind: EpochChoiceKind, requested: number | null, notice: EpochText) =>
    make(kind, fallback.series, fallback.yearsBP, requested, notice, notice)

  if (typeof requestedYearsBP !== 'number' || !Number.isFinite(requestedYearsBP) || requestedYearsBP < 0) {
    const label = (lang: 'zh' | 'en') => epochAgeLabel(fallback.yearsBP, lang)
    return fall('invalid', null, {zh: `年代缺失或无效，显示默认的 ${label('zh')}。`, en: `No valid age. Showing the default ${label('en')}.`})
  }
  const age = requestedYearsBP

  // Candidate frames inside a window, nearest first; the series order breaks ties, then the younger frame.
  let best: {series: string; yearsBP: number; distance: number} | undefined
  for (const c of eligible) {
    if (!c.windows.some(([a, b]) => age >= a - EXACT_TOLERANCE_YEARS && age <= b + EXACT_TOLERANCE_YEARS)) continue
    for (const t of c.yearsBP) {
      if (!c.windows.some(([a, b]) => t >= a && t <= b)) continue
      const distance = Math.abs(age - t)
      if (!best || distance < best.distance - 1e-9 || (Math.abs(distance - best.distance) <= 1e-9 && t < best.yearsBP))
        best = {series: c.series, yearsBP: t, distance}
    }
  }
  if (best) {
    if (best.distance <= EXACT_TOLERANCE_YEARS) return make('exact', best.series, best.yearsBP, age, none,
      {zh: '', en: ''})
    const frame = (lang: 'zh' | 'en') => epochAgeLabel(best!.yearsBP, lang)
    const off = (lang: 'zh' | 'en') => span(best!.distance, lang)
    const lead = {zh: `所选年代没有模型帧，取最近的一帧，相差 ${off('zh')}。`, en: `No frame at the selected age; using the nearest, ${off('en')} away. `}
    return make('nearest', best.series, best.yearsBP, age, {
      zh: `最近的模型帧：${frame('zh')}（相差 ${off('zh')}）。`,
      en: `Nearest model frame: ${frame('en')} (${off('en')} away).`}, lead)
  }

  // Outside every window. Edges are the last frame of one window and the first of the next.
  const windows = eligible.flatMap(c => c.windows.map(w => ({c, a: w[0], b: w[1]}))).sort((x, y) => x.a - y.a)
  const edge = (series: string, t: number) => ({series, t})
  const frameIn = (c: EpochCoverage, a: number, b: number, pick: 'first' | 'last') => {
    const inside = c.yearsBP.filter(t => t >= a && t <= b)
    return edge(c.series, pick === 'first' ? inside[0] : inside[inside.length - 1])
  }
  const top = windows.reduce((m, w) => w.b > m.b ? w : m)
  if (age > top.b) {
    const limit = (lang: 'zh' | 'en') => epochAgeLabel(top.b, lang)
    const asked = (lang: 'zh' | 'en') => epochAgeLabel(age, lang)
    if (options.outside === 'fallback') return fall('beyond', age, {
      zh: `${asked('zh')}超出模型范围（最早 ${limit('zh')}），显示默认的 ${epochAgeLabel(fallback.yearsBP, 'zh')}。`,
      en: `${asked('en')} is beyond the models (oldest ${limit('en')}). Showing the default ${epochAgeLabel(fallback.yearsBP, 'en')}.`})
    const e = frameIn(top.c, top.a, top.b, 'last')
    return make('beyond', e.series, e.t, age, {
      zh: `${asked('zh')}超出模型范围；显示最早的一帧 ${limit('zh')}，不是该年代的重建。`,
      en: `${asked('en')} is beyond the models. Showing the oldest frame, ${limit('en')}; not a reconstruction of that age.`},
      {zh: `所选年代超出模型范围。`, en: 'The selected age is beyond the models. '})
  }
  // Between two windows, or younger than the first one. The nearest younger window ends the gap.
  const below = windows.filter(w => w.b < age).reduce<typeof windows[number] | undefined>((m, w) => !m || w.b > m.b ? w : m, undefined)
  const above = windows.filter(w => w.a > age).reduce<typeof windows[number] | undefined>((m, w) => !m || w.a < m.a ? w : m, undefined)
  if (!below || !above) return fall('beyond', age, {zh: '该年代不在可用模型内，显示默认帧。', en: 'This age is outside the available models. Showing the default frame.'})
  const lo = frameIn(below.c, below.a, below.b, 'last'), hi = frameIn(above.c, above.a, above.b, 'first')
  const range = (lang: 'zh' | 'en') => `${epochAgeLabel(lo.t, lang)}–${epochAgeLabel(hi.t, lang)}`
  if (options.outside === 'fallback') return fall('gap', age, {
    zh: `${range('zh')}之间没有模型帧，显示默认的 ${epochAgeLabel(fallback.yearsBP, 'zh')}。`,
    en: `No model frame between ${range('en')}. Showing the default ${epochAgeLabel(fallback.yearsBP, 'en')}.`})
  const pick = age - lo.t <= hi.t - age ? lo : hi
  return make('gap', pick.series, pick.t, age, {
    zh: `${range('zh')}之间没有模型帧；显示较近的边界帧 ${epochAgeLabel(pick.t, 'zh')}，不是所选年代的重建。`,
    en: `No model frame between ${range('en')}. Showing the nearer edge, ${epochAgeLabel(pick.t, 'en')}; not a reconstruction of the selected age.`},
    {zh: `所选年代落在模型缺口内。`, en: 'The selected age falls in a gap between the models. '})
}

/** Pick the short or long text in the page's language. */
export const epochChoiceText = (choice: EpochChoice, lang: 'zh' | 'en', part: 'notice' | 'detail' = 'notice') => choice[part][lang]
