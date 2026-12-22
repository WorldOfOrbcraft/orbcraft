import {RAD, DEG} from '../core/angles'
import {EARTH_RADIUS_M} from '../core/physicalConstants'
import type {Position} from '../core/geojson'
import {contourAreas, contourLines} from '../data/contours'
import {bandField, bit, EXPOSED, LAKE, LAND, missingField, prepare, rangeOf, SEA, signedField, type Prepared} from './svg/reliefGrid'
import {pathData, projectX, projectY, ringsOf, toRun, lengthOf, type Frame, type Pen, type Pt, type Run} from './svg/reliefPaths'
import {
  autoLevels, degreeLabel, hex, ICE_CLASSES, indexFlags, LAKE_COLOR, LAND_STOPS, levelText, multiples, niceLength, NO_DATA_COLOR, oneLine,
  PAPER_COLOR, ramp, SEA_STOPS, SEABED_STOPS, textWidth, tickStep, utf8Length, wrap, xml,
} from './svg/reliefStyle'

/**
 * Editable vector relief map of a regional terrain grid (`reliefSvg`, `@dajiaohuang/orbcraft/production/relief-svg`).
 * Plain TypeScript on numbers and strings: no DOM, no Node, no raster, no script, no link. The output is one
 * equirectangular plane map (east right, north up) with a frame, ticks and labels, and every layer is an SVG group
 * (an Inkscape layer; a plain group in Figma), in painting order:
 *
 * `background`, `sea` (depth bands), `lakes`, `land` (height bands), `dry-seabed` (exposed seabed bands), `ice`,
 * `contours` (isobaths and isohypses, minor and index), `coastline` (sea coast and lake shores, own paths), `no-data`,
 * `graticule`, `frame` (outline, ticks, degree labels), `contour-labels`, `scale-bar`, `legend`, `credit`, `basis`, `title`.
 *
 * Colour bands are stacked: band k covers all ground of its kind at or above its lower bound, so neighbours never
 * leave hairline gaps and one fill change recolours a whole depth. The input grid is cells (values at cell centres,
 * row-major, north first); nothing in it is modified. See `docs/relief-svg.md` for accuracy and degradation.
 */
export interface ReliefSvgInput {
  /** Columns and rows of cells. */
  width: number
  height: number
  /** West, south, east, north of the region in degrees. East may exceed 180 (a region across the antimeridian). */
  bounds: readonly [number, number, number, number]
  /** Metres relative to sea level at cell centres, row-major from the north row; non-finite values are missing. */
  heights: ArrayLike<number>
  /** Non-zero where there is water; default `heights < 0`. Overrides the sign of the height, so lakes above sea level and basins below it work. */
  water?: ArrayLike<number>
  /** Non-zero where the seabed is exposed (dry); wins over `water`. */
  exposed?: ArrayLike<number>
  /** Ice thickness in metres; one metre or more counts as ice. */
  ice?: ArrayLike<number>
  /** A height value that means "no data" besides NaN and infinities. */
  noData?: number
}

export interface ReliefSvgOptions {
  title?: string
  /** Attribution, supplied by the caller and written as given (wrapped, up to four lines; in full in the metadata). */
  credit?: string
  /** What the map rests on (sources, dates, method); a line or several, written under the credit. */
  basis?: string | readonly string[]
  /** Band thresholds and contour levels in metres (negative below sea level); default fine ladders from the data. */
  levels?: readonly number[]
  /** Width of the whole image in pixels (frame and margins included). Default 1600. */
  width?: number
  /** Size cap of the text in UTF-8 bytes. Default 8 MB. */
  maxBytes?: number
  /** Latitude where east-west scale is true, degrees. Default: the middle of the region (limited to ±85). */
  standardParallel?: number
  /** Planet radius for the scale bar, metres. Default 6 371 008.8 (Earth's mean radius). */
  radiusM?: number
  /** Enclosed water up to this fraction of the region is a lake, larger bodies are sea. Default 0.04. */
  lakeMaxFraction?: number
  /** Douglas–Peucker tolerance on screen, pixels. Default 0.2. */
  tolerancePx?: number
  /** Decimals of the written coordinates (0–3). Default 2. */
  precision?: number
  contours?: boolean
  contourLabels?: boolean
  graticule?: boolean
  legend?: boolean
}

export interface ReliefSvgResult {bytes: string; details: Record<string, unknown>}

const FONT = "Helvetica, Arial, 'Noto Sans', 'Noto Sans SC', 'Microsoft YaHei', sans-serif"
const ICE_STROKE = '#9fbfd3'

interface Band {id: string; min: number | null; max: number | null; fill: string; opacity?: number; runs: Run[]}
interface Domain {id: string; label: string; unit: string; bands: Band[]}
interface Lines {level: number; index: boolean; runs: Run[]}
interface Tag {level: number; x: number; y: number; angle: number}
interface Plan {tolerance: number; decimals: number; minor: boolean; contours: boolean; labels: boolean; stride: number}

const n2 = (v: number) => String(+v.toFixed(2))

export function reliefSvg(input: ReliefSvgInput, options: ReliefSvgOptions = {}): ReliefSvgResult {
  const started = performance.now()
  const {width: cols, height: rows, heights} = input
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) throw new RangeError('reliefSvg: width and height are cell counts, at least 1')
  if (cols * rows > 64e6) throw new RangeError('reliefSvg: more than 64 million cells; cut the region or average the grid first')
  if (!input.bounds || input.bounds.length !== 4 || !input.bounds.every(Number.isFinite)) throw new RangeError('reliefSvg: bounds are [west, south, east, north] in degrees')
  const [west, south, east, north] = input.bounds
  if (!(west < east) || !(south < north) || south < -90 || north > 90 || east - west > 360 + 1e-9) {
    throw new RangeError('reliefSvg: bounds need west < east (at most 360° apart) and -90 ≤ south < north ≤ 90')
  }
  const cells = cols * rows
  for (const [name, a] of [['heights', heights], ['water', input.water], ['exposed', input.exposed], ['ice', input.ice]] as const) {
    if (a !== undefined && !(a.length >= cells)) throw new RangeError(`reliefSvg: ${name} has fewer than width × height values`)
  }
  const imageWidth = options.width ?? 1600
  if (!Number.isInteger(imageWidth) || imageWidth < 320 || imageWidth > 16384) throw new RangeError('reliefSvg: width is an integer from 320 to 16384')
  const maxBytes = options.maxBytes ?? 8e6
  if (!(maxBytes >= 4096)) throw new RangeError('reliefSvg: maxBytes is at least 4096')
  const decimals0 = options.precision ?? 2
  if (!Number.isInteger(decimals0) || decimals0 < 0 || decimals0 > 3) throw new RangeError('reliefSvg: precision is 0 to 3 decimals')
  const tolerance0 = options.tolerancePx ?? 0.2
  if (!(tolerance0 >= 0)) throw new RangeError('reliefSvg: tolerancePx is not negative')
  const radiusM = options.radiusM ?? EARTH_RADIUS_M
  if (!(radiusM > 0)) throw new RangeError('reliefSvg: radiusM is positive')
  const lakeFraction = options.lakeMaxFraction ?? 0.04
  if (!(lakeFraction >= 0 && lakeFraction <= 1)) throw new RangeError('reliefSvg: lakeMaxFraction is between 0 and 1')
  if (options.levels && !options.levels.every(Number.isFinite)) throw new RangeError('reliefSvg: levels are finite numbers')

  // ---- frame ----
  const font = Math.min(28, Math.max(10, Math.round(imageWidth / 120)))
  const extent = `${degreeLabel(west, 'lon', 0.01, false)} to ${degreeLabel(east, 'lon', 0.01, false)}, ${degreeLabel(south, 'lat', 0.01)} to ${degreeLabel(north, 'lat', 0.01)}`
  const title = oneLine(options.title ?? `Relief ${extent}`)
  const left = Math.round(font * 5.6), right = Math.round(font * 1.6), top = Math.round(font * 3.4)
  const mapWidth = imageWidth - left - right
  const parallel = Math.max(-85, Math.min(85, options.standardParallel ?? (south + north) / 2))
  const squeeze = Math.cos(parallel * RAD)
  const kx = mapWidth / (east - west), ky = kx / squeeze
  const mapHeight = (north - south) * ky
  if (!(mapHeight >= 16) || mapHeight > 32768) throw new RangeError('reliefSvg: the region is too narrow or too tall for this width; change width or bounds')
  const frame: Frame = {west, south, east, north, left, top, width: mapWidth, height: mapHeight, kx, ky}

  // ---- cells and levels ----
  const prepared = prepare({width: cols, height: rows, bounds: input.bounds, heights, water: input.water, exposed: input.exposed, ice: input.ice, noData: input.noData}, lakeFraction)
  const [lowAll, highAll] = rangeOf(prepared, bit(LAND, SEA, LAKE, EXPOSED))
  const haveData = prepared.counts.valid > 0
  const levels = options.levels
    ? [...new Set(options.levels)].sort((a, b) => a - b)
    : haveData ? autoLevels(lowAll, highAll) : []
  const warnings: string[] = []
  if (!haveData) warnings.push('no valid height: only the frame and the no-data area are drawn')
  if (!options.credit) warnings.push('no credit supplied: the map carries no attribution')
  if (!options.basis) warnings.push('no basis supplied: the map states no source of its facts')
  const cellPx: [number, number] = [mapWidth / cols, mapHeight / rows]
  if (Math.max(cellPx[0], cellPx[1]) < 0.5) warnings.push('the grid is denser than the output (cells under half a pixel): detail below the tolerance is merged')
  if (Math.min(cellPx[0], cellPx[1]) > 12) warnings.push('the grid is coarse for this width (cells over 12 px): outlines show the straight steps between cell centres')

  // ---- traced geometry, once; the pen only changes at write time ----
  const view = (values: Float64Array) => ({width: prepared.pw, height: prepared.ph, values, bounds: prepared.bounds})
  const areas = (field: Float64Array, thresholds: readonly number[]) => contourAreas(view(field), thresholds).map(a => ringsOf(frame, a.geometry))
  const stack = (id: string, set: number, thresholds: readonly number[], lo: number, hi: number, color: (m: number) => number): Band[] => {
    const edges = [lo, ...thresholds, hi], out: Band[] = []
    for (let k = 0; k <= thresholds.length; k++) {
      const runs = areas(k === 0 ? signedField(prepared, set) : bandField(prepared, set, thresholds[k - 1]), [0])[0]
      if (runs.length) out.push({id: `${id}-${k}`, min: k ? thresholds[k - 1] : null, max: k < thresholds.length ? thresholds[k] : null, fill: hex(color((edges[k] + edges[k + 1]) / 2)), runs})
    }
    return out
  }
  const within = (set: number, keep: (t: number) => boolean) => {
    const [lo, hi] = rangeOf(prepared, set)
    return {lo, hi, thresholds: levels.filter(t => t > lo && t <= hi && keep(t))}
  }
  const domains: Domain[] = []
  const counts = prepared.counts
  if (counts.sea) {
    const {lo, hi, thresholds} = within(bit(SEA), t => t < 0)
    domains.push({id: 'sea', label: 'Sea depth', unit: 'm', bands: stack('sea', bit(SEA), thresholds, lo, Math.min(hi, 0), m => ramp(SEA_STOPS, m))})
  }
  if (counts.lake) {
    const runs = areas(signedField(prepared, bit(LAKE)), [0])[0]
    if (runs.length) domains.push({id: 'lakes', label: 'Lakes', unit: '', bands: [{id: 'lake', min: null, max: null, fill: hex(LAKE_COLOR), runs}]})
  }
  if (counts.land + counts.exposed) {
    const {lo, hi, thresholds} = within(bit(LAND, EXPOSED), t => t > 0)
    domains.push({id: 'land', label: 'Elevation', unit: 'm', bands: stack('land', bit(LAND, EXPOSED), thresholds, lo, hi, m => ramp(LAND_STOPS, m))})
  }
  if (counts.exposed) {
    const {lo, hi, thresholds} = within(bit(EXPOSED), () => true)
    domains.push({id: 'dry-seabed', label: 'Exposed seabed', unit: 'm', bands: stack('dry-seabed', bit(EXPOSED), thresholds, lo, hi, m => ramp(SEABED_STOPS, m))})
  }
  if (counts.ice) {
    const classes = ICE_CLASSES.filter(c => c[0] <= prepared.iceMax)
    const sets = areas(prepared.ice, classes.map(c => c[0])), bands: Band[] = []
    classes.forEach((c, k) => {
      if (sets[k].length) bands.push({id: `ice-${k}`, min: c[0], max: classes[k + 1]?.[0] ?? null, fill: hex(c[1]), opacity: c[2], runs: sets[k]})
    })
    if (bands.length) domains.push({id: 'ice', label: 'Ice thickness', unit: 'm', bands})
  }
  const noData: Run[] = counts.missing && haveData ? areas(missingField(prepared), [0])[0] : []
  if (counts.missing && !haveData) noData.push({pts: [[left, top], [left + mapWidth, top], [left + mapWidth, top + mapHeight], [left, top + mapHeight]], closed: true})

  const runsOf = (list: readonly Position[][]) => list.flatMap(line => {
    const closed = line.length > 3 && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1]
    const run = toRun(frame, line, closed)
    return run ? [run] : []
  })
  const coast = counts.sea ? runsOf(contourLines(view(signedField(prepared, bit(SEA))), [0])[0].lines) : []
  const shore = counts.lake ? runsOf(contourLines(view(signedField(prepared, bit(LAKE))), [0])[0].lines) : []
  const lineLevels = haveData ? levels.filter(t => t !== 0 && t > lowAll && t < highAll) : []
  const flags = indexFlags(lineLevels)
  const lines: Lines[] = lineLevels.length
    ? contourLines(view(prepared.height), lineLevels).map((set, i) => ({level: set.level, index: flags[i], runs: runsOf(set.lines)})).filter(l => l.runs.length)
    : []
  const tags = labelPlaces(lines.filter(l => l.index), font)

  // ---- writing ----
  const lw = font / 13
  const columns = tickStep(kx, ky, font * 5.5)
  const lonTicks = multiples(west, east, columns.step), latTicks = multiples(south, north, columns.step)
  const lonMinor = multiples(west, east, columns.step / columns.minor), latMinor = multiples(south, north, columns.step / columns.minor)
  const creditText = options.credit ? oneLine(options.credit).slice(0, 4000) : ''
  const basisList = (typeof options.basis === 'string' ? [options.basis] : [...(options.basis ?? [])]).map(s => oneLine(String(s)).slice(0, 4000)).filter(Boolean).slice(0, 64)
  const wrapEm = mapWidth / (font * 0.85)
  const creditLines = creditText ? wrap(creditText, wrapEm, 4) : {lines: [], truncated: false}
  const basisLines = basisList.length ? wrap(basisList.join('\n'), wrapEm, 8) : {lines: [], truncated: false}
  if (creditLines.truncated) warnings.push('credit is longer than four lines and is cut in the drawing; the metadata holds all of it')
  if (basisLines.truncated) warnings.push('basis is longer than eight lines and is cut in the drawing; the metadata holds all of it')
  const meta = {
    generator: 'orbcraft reliefSvg', projection: 'equirectangular', standardParallelDeg: parallel, radiusM, bounds: [west, south, east, north],
    grid: {columns: cols, rows, cellDeg: prepared.cellDeg}, levels, credit: creditText || null, basis: basisList,
  }

  const write = (plan: Plan) => {
    const pen: Pen = {tolerance: plan.tolerance, decimals: plan.decimals, minArea: Math.max(0.05, plan.tolerance * plan.tolerance * 0.5)}
    const stats: Record<string, {paths: number; points: number}> = {}
    const count = (layer: string, p: {points: number; paths: number}) => {
      const s = stats[layer] ??= {paths: 0, points: 0}
      s.paths += p.paths; s.points += p.points
    }
    const layer = (id: string, label: string, inner: string, extra = '') => inner ? `<g id="${id}" inkscape:groupmode="layer" inkscape:label="${label}"${extra}>${inner}</g>` : ''
    const kept: Domain[] = domains.map(d => ({...d, bands: d.bands.filter((_, i) => i % plan.stride === 0)}))
    const parts: string[] = []
    const body = (d: Domain) => {
      let s = ''
      for (const b of d.bands) {
        const p = pathData(b.runs, pen)
        if (!p.d) continue
        count(d.id, p)
        const extra = d.id === 'ice' ? ` stroke="${ICE_STROKE}" stroke-width="${n2(0.5 * lw)}"` : ''
        s += `<path id="${b.id}"${b.min !== null ? ` data-min="${levelNumber(b.min)}"` : ''}${b.max !== null ? ` data-max="${levelNumber(b.max)}"` : ''} fill="${b.fill}"${b.opacity ? ` fill-opacity="${b.opacity}"` : ''}${extra} d="${p.d}"/>`
      }
      return s
    }
    parts.push(layer('background', 'Background', `<rect x="${left}" y="${top}" width="${n2(mapWidth)}" height="${n2(mapHeight)}" fill="${hex(PAPER_COLOR)}"/>`))
    for (const d of kept) parts.push(layer(d.id, d.label, body(d), ' fill-rule="evenodd" stroke="none"'))

    if (plan.contours && lines.length) {
      const group = (id: string, signSea: boolean, idx: boolean, stroke: string, width: number) => {
        let s = ''
        for (const l of lines) {
          if ((l.level < 0) !== signSea || l.index !== idx) continue
          const p = pathData(l.runs, pen)
          if (!p.d) continue
          count('contours', p)
          s += `<path data-level="${levelNumber(l.level)}" d="${p.d}"/>`
        }
        return s ? `<g id="${id}" stroke="${stroke}" stroke-width="${n2(width * lw)}">${s}</g>` : ''
      }
      const sea = group('isobaths-minor', true, false, '#2f6a96', 0.35), seaIndex = group('isobaths-index', true, true, '#2f6a96', 0.8)
      const land = group('isohypses-minor', false, false, '#7b5a3c', 0.35), landIndex = group('isohypses-index', false, true, '#7b5a3c', 0.8)
      const minor = plan.minor
      const inner = (minor ? sea + land : '') + seaIndex + landIndex
      parts.push(layer('contours', 'Contours', inner, ' fill="none" stroke-opacity=".55" stroke-linejoin="round" stroke-linecap="round"'))
    }
    {
      const c = pathData(coast, pen), s = pathData(shore, pen)
      count('coastline', c); count('coastline', s)
      const inner = (c.d ? `<path id="coast" stroke="#0f3554" stroke-width="${n2(1.1 * lw)}" d="${c.d}"/>` : '') +
        (s.d ? `<path id="lake-shore" stroke="#1b5f8a" stroke-width="${n2(0.7 * lw)}" d="${s.d}"/>` : '')
      parts.push(layer('coastline', 'Coastline', inner, ' fill="none" stroke-linejoin="round" stroke-linecap="round"'))
    }
    if (noData.length) {
      const p = pathData(noData, pen)
      count('no-data', p)
      if (p.d) parts.push(layer('no-data', 'No data', `<path id="no-data-area" data-class="no-data" fill="${hex(NO_DATA_COLOR)}" stroke="#9aa3ab" stroke-width="${n2(0.5 * lw)}" stroke-dasharray="${n2(3 * lw)} ${n2(2 * lw)}" d="${p.d}"/>`, ' fill-rule="evenodd"'))
    }

    // Graticule, frame, degree labels.
    const X = (lon: number) => projectX(frame, lon), Y = (lat: number) => projectY(frame, lat)
    const bottom = top + mapHeight, rightEdge = left + mapWidth
    if (options.graticule !== false) {
      const lon = lonTicks.filter(v => v > west && v < east).map(v => `M${n2(X(v))} ${n2(top)}V${n2(bottom)}`).join('')
      const lat = latTicks.filter(v => v > south && v < north).map(v => `M${n2(left)} ${n2(Y(v))}H${n2(rightEdge)}`).join('')
      const inner = (lon ? `<path id="graticule-meridians" d="${lon}"/>` : '') + (lat ? `<path id="graticule-parallels" d="${lat}"/>` : '')
      parts.push(layer('graticule', 'Graticule', inner, ` fill="none" stroke="#22313f" stroke-opacity=".22" stroke-width="${n2(0.5 * lw)}"`))
    }
    const tickLong = font * 0.55, tickShort = font * 0.3
    const minorGap = Math.min(kx, ky) * columns.step / columns.minor
    const ticks = (values: number[], at: (v: number) => number, edge: 'bottom' | 'left', length: number) =>
      values.map(v => edge === 'bottom' ? `M${n2(at(v))} ${n2(bottom)}v${n2(length)}` : `M${n2(left)} ${n2(at(v))}h${n2(-length)}`).join('')
    const major = ticks(lonTicks, X, 'bottom', tickLong) + ticks(latTicks, Y, 'left', tickLong)
    const minorOnly = (values: number[], major2: number[]) => values.filter(v => !major2.some(m => Math.abs(m - v) < 1e-9))
    const minorTicks = minorGap >= 5 ? ticks(minorOnly(lonMinor, lonTicks), X, 'bottom', tickShort) + ticks(minorOnly(latMinor, latTicks), Y, 'left', tickShort) : ''
    let labels = ''
    for (const v of lonTicks) labels += `<text x="${n2(X(v))}" y="${n2(bottom + tickLong + font * 1.05)}" text-anchor="middle">${xml(degreeLabel(v, 'lon', columns.step))}</text>`
    for (const v of latTicks) labels += `<text x="${n2(left - tickLong - font * 0.4)}" y="${n2(Y(v) + font * 0.35)}" text-anchor="end">${xml(degreeLabel(v, 'lat', columns.step))}</text>`
    parts.push(layer('frame', 'Frame',
      `<rect id="outline" x="${left}" y="${top}" width="${n2(mapWidth)}" height="${n2(mapHeight)}" fill="none" stroke="#2b3742" stroke-width="${n2(lw)}"/>` +
      `<path id="ticks-major" fill="none" stroke="#2b3742" stroke-width="${n2(lw)}" d="${major}"/>` +
      (minorTicks ? `<path id="ticks-minor" fill="none" stroke="#2b3742" stroke-width="${n2(0.6 * lw)}" d="${minorTicks}"/>` : '') +
      `<g id="tick-labels" font-size="${font}" fill="#2b3742">${labels}</g>`))

    if (plan.contours && plan.labels && tags.length) {
      const t = tags.map(g => `<text transform="translate(${n2(g.x)} ${n2(g.y)}) rotate(${n2(g.angle)})" text-anchor="middle" dy=".35em">${xml(levelText(g.level))} m</text>`).join('')
      parts.push(layer('contour-labels', 'Contour labels', t, ` font-size="${n2(font * 0.75)}" fill="#26303a" stroke="#ffffff" stroke-opacity=".75" stroke-width="${n2(font * 0.22)}" stroke-linejoin="round" paint-order="stroke"`))
    }

    // Footer: scale bar, legend, credit, basis.
    let y = bottom + font * 2.9
    const kmPerDegree = RAD * radiusM * squeeze / 1000
    const pxPerKm = kx / kmPerDegree
    const km = niceLength(Math.max(font * 5, mapWidth / 14) / pxPerKm), bar = km * pxPerKm
    const scale = `<rect x="${left}" y="${n2(y)}" width="${n2(bar / 2)}" height="${n2(font * 0.5)}" fill="#2b3742"/>` +
      `<rect x="${n2(left + bar / 2)}" y="${n2(y)}" width="${n2(bar / 2)}" height="${n2(font * 0.5)}" fill="#ffffff" stroke="#2b3742" stroke-width="${n2(0.6 * lw)}"/>` +
      `<text x="${left}" y="${n2(y + font * 1.4)}" font-size="${n2(font * 0.85)}" fill="#2b3742">0</text>` +
      `<text x="${n2(left + bar)}" y="${n2(y + font * 1.4)}" font-size="${n2(font * 0.85)}" text-anchor="middle" fill="#2b3742">${km} km</text>` +
      `<text x="${n2(rightEdge)}" y="${n2(y + font * 0.45)}" font-size="${n2(font * 0.85)}" text-anchor="end" fill="#2b3742">${xml(`Equirectangular, true scale along ${degreeLabel(parallel, 'lat', 0.01)}`)}</text>`
    parts.push(layer('scale-bar', 'Scale bar', scale))
    y += font * 2.4

    let legend = ''
    const swatches = (d: Domain) => d.bands
    for (const d of kept) {
      if (d.id === 'lakes' || !swatches(d).length) continue
      const list = swatches(d), labelWidth = font * 9.5, sw = Math.max(6, Math.min(font * 2.6, (mapWidth - labelWidth) / list.length))
      const stride = Math.max(1, Math.ceil(font * 3.6 / sw))
      let row = `<text x="${left}" y="${n2(y + font * 0.8)}" font-size="${n2(font * 0.85)}" fill="#2b3742">${xml(d.label + (d.unit ? ', ' + d.unit : ''))}</text>`
      list.forEach((b, k) => {
        const x = left + labelWidth + k * sw
        row += `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(sw)}" height="${n2(font)}" fill="${b.fill}"${b.opacity ? ` fill-opacity="${b.opacity}"` : ''} stroke="#2b3742" stroke-opacity=".5" stroke-width="${n2(0.4 * lw)}"/>`
        if (b.min !== null && k % stride === 0) row += `<text x="${n2(x)}" y="${n2(y + font * 2)}" font-size="${n2(font * 0.7)}" text-anchor="middle" fill="#2b3742">${xml(levelText(b.min))}</text>`
      })
      legend += `<g id="legend-${d.id}">${row}</g>`
      y += font * 2.9
    }
    const single: string[] = []
    let sx = left
    const swatch = (id: string, fill: string, name: string) => {
      single.push(`<rect id="${id}" x="${n2(sx)}" y="${n2(y)}" width="${n2(font * 1.6)}" height="${n2(font)}" fill="${fill}" stroke="#2b3742" stroke-opacity=".5" stroke-width="${n2(0.4 * lw)}"/>` +
        `<text x="${n2(sx + font * 2)}" y="${n2(y + font * 0.8)}" font-size="${n2(font * 0.85)}" fill="#2b3742">${xml(name)}</text>`)
      sx += font * 2 + textWidth(name) * font * 0.85 + font * 1.6
    }
    if (kept.some(d => d.id === 'lakes')) swatch('legend-lake', hex(LAKE_COLOR), 'Lake')
    if (noData.length) swatch('legend-no-data', hex(NO_DATA_COLOR), 'No data')
    if (single.length) {legend += `<g id="legend-other">${single.join('')}</g>`; y += font * 2}
    if (options.legend !== false) parts.push(layer('legend', 'Legend', legend))

    const textBlock = (id: string, label: string, lines: readonly string[]) => {
      if (!lines.length) return ''
      let s = ''
      lines.forEach((line, i) => {s += `<text x="${left}" y="${n2(y + font * 0.85 + i * font * 1.3)}">${xml(line)}</text>`})
      y += lines.length * font * 1.3 + font * 0.5
      return layer(id, label, s, ` font-size="${n2(font * 0.85)}" fill="#46515c"`)
    }
    parts.push(textBlock('credit', 'Credit', creditLines.lines), textBlock('basis', 'Basis', basisLines.lines))
    parts.push(layer('title', 'Title', `<text x="${left}" y="${n2(top - font * 1.2)}" font-size="${n2(font * 1.5)}" font-weight="600" fill="#1d2630">${xml(title)}</text>`))

    const svgHeight = Math.ceil(y + font * 0.4)
    const text = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${imageWidth}" height="${svgHeight}" viewBox="0 0 ${imageWidth} ${svgHeight}" font-family="${FONT}">` +
      `<title>${xml(title)}</title>` +
      `<desc>${xml(`Relief map, equirectangular, ${extent}. Layers: sea depth bands, lakes, land height bands, exposed seabed, ice, contours, coastline, graticule.${creditText ? ' Credit: ' + creditText : ''}`)}</desc>` +
      `<metadata id="orbcraft-relief">${xml(JSON.stringify(meta))}</metadata>` +
      parts.join('') + '</svg>\n'
    return {text, size: utf8Length(text), height: svgHeight, stats, kept: kept.map(d => ({id: d.id, bands: d.bands.length}))}
  }

  // ---- budget: write, then coarsen the pen and drop detail until the text fits ----
  const plan: Plan = {tolerance: tolerance0, decimals: decimals0, minor: true, contours: options.contours !== false, labels: options.contourLabels !== false, stride: 1}
  const steps: (() => string | null)[] = [
    () => plan.tolerance < 0.5 ? (plan.tolerance = 0.5, 'tolerance 0.5 px') : null,
    () => plan.decimals > 1 ? (plan.decimals = 1, 'coordinates to 1 decimal') : null,
    () => plan.tolerance < 1 ? (plan.tolerance = 1, 'tolerance 1 px') : null,
    () => plan.minor && plan.contours ? (plan.minor = false, 'minor contour lines dropped') : null,
    () => plan.labels && plan.contours ? (plan.labels = false, 'contour labels dropped') : null,
    () => plan.stride < 2 ? (plan.stride = 2, 'colour bands thinned to every 2nd') : null,
    () => plan.tolerance < 2 ? (plan.tolerance = 2, 'tolerance 2 px') : null,
    () => plan.contours ? (plan.contours = false, 'all contour lines dropped') : null,
    () => plan.stride < 4 ? (plan.stride = 4, 'colour bands thinned to every 4th') : null,
    () => plan.decimals > 0 ? (plan.decimals = 0, 'coordinates to whole pixels') : null,
    () => plan.tolerance < 4 ? (plan.tolerance = 4, 'tolerance 4 px') : null,
  ]
  const degraded: string[] = []
  let out = write(plan), attempts = 1
  for (const step of steps) {
    if (out.size <= maxBytes) break
    const name = step()
    if (!name) continue
    degraded.push(name)
    out = write(plan); attempts++
  }
  const details: Record<string, unknown> = {
    format: 'svg', width: imageWidth, height: out.height, bytes: out.size, maxBytes, overBudget: out.size > maxBytes, degraded, attempts,
    projection: {type: 'equirectangular', standardParallelDeg: parallel, radiusM, pixelsPerDegree: [kx, ky], metresPerPixelEast: metresPerPx(kx, radiusM, squeeze), metresPerPixelNorth: RAD * radiusM / ky},
    bounds: [west, south, east, north], map: {left, top, width: mapWidth, height: mapHeight},
    grid: {columns: cols, rows, cellDeg: prepared.cellDeg, cellPx, valid: counts.valid, missing: counts.missing},
    cells: {sea: counts.sea, lake: counts.lake, land: counts.land, exposed: counts.exposed, ice: counts.ice},
    levels, bands: out.kept, layers: out.stats, ticks: {stepDeg: columns.step, minorPerStep: columns.minor},
    pen: {tolerancePx: plan.tolerance, decimals: plan.decimals, colourBandStride: plan.stride},
    credit: creditText || null, basis: basisList, warnings, ms: Math.round(performance.now() - started),
  }
  return {bytes: out.text, details}
}

const metresPerPx =(kx: number, radiusM: number, squeeze: number) => RAD * radiusM * squeeze / kx
const levelNumber = (v: number) => String(+v.toPrecision(8))

/** One label per index level: at the middle of its longest line, turned along it and never upside down; crowded places are skipped. */
function labelPlaces(index: readonly Lines[], font: number): Tag[] {
  const found: (Tag & {length: number})[] = []
  for (const l of index) {
    let best: Run | null = null, bestLength = 0
    for (const run of l.runs) {
      const length = lengthOf(run.pts, run.closed)
      if (length > bestLength) {best = run; bestLength = length}
    }
    if (!best || bestLength < font * 10) continue
    const pts: Pt[] = best.closed ? [...best.pts, best.pts[0]] : best.pts
    let walk = bestLength / 2
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], s = Math.hypot(dx, dy)
      if (walk <= s && s > 0) {
        let angle = Math.atan2(dy, dx) * DEG
        if (angle > 90) angle -= 180
        else if (angle <= -90) angle += 180
        found.push({level: l.level, x: pts[i - 1][0] + dx * walk / s, y: pts[i - 1][1] + dy * walk / s, angle, length: bestLength})
        break
      }
      walk -= s
    }
  }
  found.sort((a, b) => b.length - a.length)
  const placed: Tag[] = []
  for (const g of found) {
    if (placed.length >= 80) break
    if (placed.every(p => Math.hypot(p.x - g.x, p.y - g.y) > font * 6)) placed.push(g)
  }
  return placed
}
