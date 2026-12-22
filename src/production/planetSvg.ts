import type {MultiPolygon, Position} from '../core/geojson'
import {contourAreas, contourLines} from '../data/contours'
import type {Production} from './scene'
import {shotAt} from './timeline'
import {RAD} from '../core/angles'
import {pointInRings} from '../geometry/planar'
import {light, space, starHash} from './light'
import {Globe} from './svg/globe'
import {classColors, decimate, gridView, heights, hex, lightField, niceInterval, sampleGrid, thresholds, validSteps} from './svg/terrain'

/**
 * Self-contained, editable vector map of a production planet (`planetSvg`). The globe is drawn as the production
 * camera sees it at one frame (frame 0 of the path by default): orthographic, east right, north up, the disc radius
 * from the shot's `fill` and the mesh extent as `render` uses them. Layers are SVG groups (Inkscape layers too):
 *
 * - `background`: the space backdrop of the raster (base colour, limb glow as a radial gradient, the same hashed
 *   stars as one 1 px square each), or nothing for a transparent background.
 * - `terrain`: one filled path per colour class, stacked from the lowest; class i covers all ground at or above its
 *   lower bound, so neighbouring classes never leave hairline gaps. Colours are the mean mesh colours of each class.
 * - `missing`: nodes without data, in the raster's grey.
 * - `glint`: the sun's specular spot, placed between water and land classes so land covers it.
 * - `shading`: the renderer's light factor (sun on the mesh normal, relief included) as stacked translucent layers.
 * - `contours`, `coastline`, `graticule` (with the antimeridian as its own path) and `limb` (the rim light).
 *
 * Areas come from `data/contours` on an exact decimation of the mesh grid and are folded onto the disc by
 * {@link Globe}; nothing is drawn per triangle. `step` is chosen so a grid cell spans at least `minCellPx` at the
 * centre, and a result above `maxBytes` is rebuilt coarser, then with fewer shading layers, without contour lines and
 * without stars; every step taken is listed in `details.degraded`. The scene is not modified.
 */
export interface PlanetSvgOptions {
  width?: number
  height?: number
  /** Camera frame; default 0 (the first key of a path, or the turntable start). */
  frame?: number
  /** Fixed grid step (every k-th mesh node); default automatic. */
  step?: number
  /** Smallest grid cell at the disc centre for the automatic step, pixels. Default 1.5. */
  minCellPx?: number
  /** Splits of each built-in palette interval. Default 3. */
  bandSteps?: number
  /** Number of quantile classes for custom materials. Default 16. */
  bands?: number
  /** Light layers; `levels` dark steps (default 7), `soften` a blur in pixels (default 0.6 · cell, 0 for crisp edges). */
  shading?: boolean | {levels?: number; soften?: number}
  /** Contour lines; `intervalM` in metres (default about 10 lines over the range), every `index`-th drawn bolder. */
  contours?: boolean | {intervalM?: number; index?: number}
  coastline?: boolean
  /** Graticule every `stepDeg` (default 30); `antimeridian` draws the 180° meridian apart (default true). */
  graticule?: boolean | {stepDeg?: number; antimeridian?: boolean}
  /** Rim light and ocean glint. Default true. */
  limb?: boolean
  /** Default the recipe's background. */
  background?: 'space' | 'transparent'
  /** Hashed stars on a space background. Default true. */
  stars?: boolean
  /** Douglas–Peucker tolerance on screen, pixels. Default 0.25. */
  tolerancePx?: number
  /** Near-side rings below this area (square pixels) are dropped. Default 0.5. */
  minAreaPx?: number
  /** Decimals of coordinates. Default 1. */
  precision?: number
  /** Size cap of the text in UTF-8 bytes. Default 8 MB. */
  maxBytes?: number
  title?: string
}

interface Plan {step: number; shade: number; contours: boolean; stars: boolean}

const ESC: Record<string,string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ESC[c])
const num = (v: number, d = 2) => {const r = +v.toFixed(d); return String(Object.is(r,-0) ? 0 : r)}

export function planetSvg(scene: Production, options: PlanetSvgOptions = {}): {bytes: string, details: Record<string,unknown>} {
  const started = performance.now()
  const r = scene.settings
  const width = options.width ?? r.width, height = options.height ?? r.height
  if (![width,height].every(v => Number.isInteger(v) && v >= 16 && v <= 16384)) throw RangeError('Invalid SVG dimensions')
  const frame = options.frame ?? 0
  const shot = shotAt(r,frame,scene.plugins)
  const radiusPx = Math.min(width,height)*shot.fill/2
  // The raster scales the mesh extent (highest relief) to the shot radius; the sea-level sphere sits inside it.
  const sphere = radiusPx*r.radiusM/scene.extentM
  const n = r.segments
  const steps = validSteps(n)
  const cellAt = (k: number) => sphere*2*Math.PI/n*k
  const minCell = options.minCellPx ?? 1.5
  if (options.step !== undefined && !steps.includes(options.step)) throw RangeError('Invalid SVG grid step: choose one of ' + steps.join(', '))
  const autoStep = steps.find(k => cellAt(k) >= minCell) ?? steps[steps.length-1]
  const maxBytes = options.maxBytes ?? 8e6
  if (!(maxBytes >= 4096)) throw RangeError('Invalid maxBytes')
  const shadingOption = options.shading ?? true
  const levels0 = shadingOption === false ? 0 : Math.max(1, Math.min(16, Math.round((typeof shadingOption === 'object' && shadingOption.levels) || 7)))
  const background = options.background ?? r.background
  const plan: Plan = {step: options.step ?? autoStep, shade: levels0, contours: options.contours !== false,
    stars: background === 'space' && options.stars !== false}
  const h = heights(scene)
  const degraded: string[] = []
  let attempt = build(plan), attempts = 1
  while (attempt.size > maxBytes) {
    const ratio = attempt.size/maxBytes
    const coarser = steps.find(k => k > plan.step && k >= plan.step*Math.min(ratio,4))
    if (coarser !== undefined && options.step === undefined && cellAt(coarser) <= Math.max(minCell*8, 12)) {
      degraded.push(`grid step ${plan.step} → ${coarser}`)
      plan.step = coarser
    } else if (plan.shade > 2) {
      degraded.push(`shading levels ${plan.shade} → ${Math.max(2, plan.shade >> 1)}`)
      plan.shade = Math.max(2, plan.shade >> 1)
    } else if (plan.contours) {
      degraded.push('contour lines dropped'); plan.contours = false
    } else if (plan.stars) {
      degraded.push('stars dropped'); plan.stars = false
    } else if (plan.shade) {
      degraded.push('shading dropped'); plan.shade = 0
    } else if (coarser !== undefined && options.step === undefined) {
      degraded.push(`grid step ${plan.step} → ${coarser}`)
      plan.step = coarser
    } else break
    attempt = build(plan)
    attempts++
  }
  const details: Record<string,unknown> = {
    format: 'svg', width, height, frame, bytes: attempt.size, overBudget: attempt.size > maxBytes, maxBytes,
    center: {longitude: shot.longitude, latitude: shot.latitude}, fill: shot.fill,
    radiusPx, sphereRadiusPx: sphere,
    lod: {segments: n, step: plan.step, autoStep, gridColumns: n/plan.step + 1, gridRows: n/2/plan.step + 1, cellPx: cellAt(plan.step)},
    degraded, attempts,
    ...attempt.stats,
    source: scene.source, sourceId: scene.sourceId, data: scene.data, heightSource: h.origin, missingSamples: scene.missing,
    ms: Math.round(performance.now() - started),
  }
  return {bytes: attempt.text, details}

  function build(p: Plan) {
    const globe = new Globe({longitude: shot.longitude, latitude: shot.latitude, cx: width/2, cy: height/2, radius: sphere,
      precision: options.precision ?? 1, tolerance: options.tolerancePx ?? .25, minArea: options.minAreaPx ?? .5})
    const [ax, ay] = globe.antipode()
    const g = decimate(n,p.step), hv = sampleGrid(g,h.values), grid = gridView(g,hv)
    const T = thresholds(scene,h.values,options.bands ?? 16,options.bandSteps ?? 3)
    const colors = classColors(scene,h.values,T)
    const area = (geometry: MultiPolygon) => {
      let d = ''
      for (const polygon of geometry.coordinates) for (const ring of polygon) d += globe.ring(ring)
      if (pointInRings(geometry.coordinates.flat(),ax,ay)) d += globe.circle()
      return d
    }
    const lines = (list: readonly Position[][]) => list.map(l => globe.line(l)).join('')
    const {cx, cy} = globe.view, R = num(sphere)
    const defs: string[] = [`<clipPath id="disc"><circle cx="${num(cx)}" cy="${num(cy)}" r="${R}"/></clipPath>`]
    const body: string[] = []
    const layer = (id: string, label: string, inner: string, extra = '') =>
      inner ? `<g id="${id}" inkscape:groupmode="layer" inkscape:label="${label}"${extra}>${inner}</g>` : ''

    // Background: the raster's space colour, limb glow and hashed stars.
    if (background === 'space') {
      const far = Math.hypot(width,height)/2, stops: string[] = []
      const us = [0,.5,.8,.9,.94,.97,.985,1,1.015,1.03,1.06,1.1,1.16,1.25,1.4,1.7,2.2,3,4.5,7,12]
      for (const u of us) {
        if (u*radiusPx > far && stops.length) break
        const glow = 1/(1 + space.falloff*Math.abs(u*u - 1))
        const c = space.base.map((b, i) => Math.round(Math.min(255, b + glow*space.glow[i])))
        stops.push(`<stop offset="${num(Math.min(1,u*radiusPx/far),4)}" stop-color="${hex(c[0] << 16 | c[1] << 8 | c[2])}"/>`)
      }
      defs.push(`<radialGradient id="space-glow" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${num(far)}">${stops.join('')}</radialGradient>`)
      let stars = ''
      if (p.stars) {
        const buckets: string[][] = Array.from({length: 8}, () => [])
        const last = Array.from({length: 8}, () => [0,0])
        const inner = sphere*sphere
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const s = starHash(r.seed, x + y*width)
          if (s >= space.star.threshold) continue
          const dx = x + .5 - cx, dy = y + .5 - cy
          if (dx*dx + dy*dy < inner) continue
          const b = (s & space.star.mask) >> 4, at = last[b]
          buckets[b].push(`m${x-at[0]} ${y-at[1]}h1v1h-1z`)
          at[0] = x; at[1] = y
        }
        stars = buckets.map((list, b) => {
          if (!list.length) return ''
          const v = Math.min(255, space.base[2] + space.star.base + b*16 + 8)
          return `<path fill="${hex(v << 16 | v << 8 | v)}" d="M0 0${list.join('')}"/>`
        }).join('')
      }
      body.push(layer('background','Background',`<rect width="${width}" height="${height}" fill="url(#space-glow)"/>` +
        (stars ? `<g id="stars">${stars}</g>` : '')))
    }

    // Terrain classes, stacked from the lowest; the glint sits above the last water class.
    const water = (rgb: number) => (rgb & 255) > (rgb >> 16 & 255)*light.glint.water
    let waterTop = 0
    while (waterTop < colors.length && water(colors[waterTop])) waterTop++
    const classes: Record<string,unknown>[] = []
    const terrain: string[] = [`<circle id="class-0" cx="${num(cx)}" cy="${num(cy)}" r="${R}" fill="${hex(colors[0])}" data-below="${T[0] ?? ''}"/>`]
    classes.push({id: 'class-0', max: T[0] ?? null, color: hex(colors[0])})
    const areas = T.length ? contourAreas(grid,T) : []
    let glint = ''
    if (options.limb !== false && waterTop > 0) {
      const G = light.glint.direction, gx = cx + sphere*G[0], gy = cy - sphere*G[1], stops: string[] = []
      for (const deg of [0,2,4,6,8,10,13,16,20,26]) {
        const a = light.glint.gain/255*Math.cos(deg*RAD)**light.glint.power
        stops.push(`<stop offset="${num(deg/26,3)}" stop-color="#fff" stop-opacity="${num(a,3)}"/>`)
      }
      defs.push(`<radialGradient id="glint-spot" gradientUnits="userSpaceOnUse" cx="${num(gx)}" cy="${num(gy)}" r="${num(sphere*Math.sin(26*RAD))}">${stops.join('')}</radialGradient>`)
      glint = layer('glint','Glint',`<circle cx="${num(gx)}" cy="${num(gy)}" r="${num(sphere*Math.sin(26*RAD))}" fill="url(#glint-spot)"/>`)
    }
    if (waterTop === 1 && glint) terrain.push(glint)
    for (let i = 0; i < areas.length; i++) {
      const d = area(areas[i].geometry), id = `class-${i+1}`
      classes.push({id, min: T[i], max: T[i+1] ?? null, color: hex(colors[i+1])})
      if (d) terrain.push(`<path id="${id}" fill="${hex(colors[i+1])}" data-min="${T[i]}"${T[i+1] !== undefined ? ` data-max="${T[i+1]}"` : ''} d="${d}"/>`)
      if (i+2 === waterTop && glint) terrain.push(glint)
    }
    body.push(layer('terrain','Terrain',terrain.join('')))

    // Missing samples.
    let missing = 0
    const holes = new Float64Array(hv.length)
    for (let i = 0; i < hv.length; i++) if (Number.isNaN(hv[i])) {holes[i] = 1; missing++}
    if (missing) {
      const d = area(contourAreas(gridView(g,holes),[.5])[0].geometry)
      if (d) body.push(layer('missing','No data',`<path fill="#626262" d="${d}"/>`, ' data-class="missing"'))
    }

    // Shading: stacked dark layers at falling light factors, then one highlight.
    let shadeLayers = 0
    if (p.shade) {
      const k = lightField(scene,g,(x,y,z,out) => globe.rotate(x,y,z,out))
      const neg = k.map(v => -v)
      const top = .98, bottom = light.ambient + .08
      const K = Array.from({length: p.shade}, (_, i) => top - (top-bottom)*i/Math.max(1,p.shade-1))
      const dark = contourAreas(gridView(g,neg),K.map(v => -v))
      let factor = 1
      const parts: string[] = []
      for (let i = 0; i < K.length; i++) {
        const lower = i+1 < K.length ? K[i+1] : light.ambient
        const target = (K[i] + lower)/2, alpha = 1 - target/factor
        factor = target
        const d = area(dark[i].geometry)
        if (d && alpha > .002) {parts.push(`<path fill="#000" fill-opacity="${num(alpha,3)}" data-light-below="${num(K[i],3)}" d="${d}"/>`); shadeLayers++}
      }
      const bright = contourAreas(gridView(g,k),[1.08])[0]
      const d = area(bright.geometry)
      if (d) {parts.push(`<path fill="#fff" fill-opacity=".09" data-light-above="1.08" d="${d}"/>`); shadeLayers++}
      const soften = typeof shadingOption === 'object' && shadingOption.soften !== undefined ? shadingOption.soften : .6*cellAt(p.step)
      let extra = ''
      if (soften > 0) {
        defs.push(`<filter id="soften" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${num(soften)}"/></filter>`)
        extra = ' filter="url(#soften)"'
      }
      if (parts.length) body.push(layer('shading','Shading',`<g${extra}>${parts.join('')}</g>`))
    }

    // Contour lines at a round interval, bolder every index-th; sea level is the coastline.
    let contourCount = 0, interval = 0
    let lo = Infinity, hi = -Infinity
    for (const v of hv) if (Number.isFinite(v)) {if (v < lo) lo = v; if (v > hi) hi = v}
    const contourOption = typeof options.contours === 'object' ? options.contours : {}
    if (p.contours && hi > lo) {
      interval = contourOption.intervalM ?? niceInterval(hi-lo,10)
      if (!(interval > 0)) throw RangeError('Invalid contour interval')
      const index = contourOption.index ?? 5
      const levels: number[] = []
      for (let v = Math.ceil(lo/interval)*interval; v <= hi && levels.length < 400; v += interval) if (Math.abs(v) > interval*1e-9) levels.push(v)
      const sets = contourLines(grid,levels)
      const parts: string[] = []
      for (const set of sets) {
        const d = lines(set.lines)
        if (!d) continue
        const major = Math.round(set.level/interval) % index === 0, sea = set.level < 0
        parts.push(`<path class="${major ? 'index' : 'minor'} ${sea ? 'depth' : 'height'}" data-level="${num(set.level,3)}" d="${d}"/>`)
        contourCount++
      }
      if (parts.length) body.push(layer('contours','Contours',parts.join(''),
        ' fill="none" stroke-linejoin="round" stroke-linecap="round"'))
    }
    let coast = false
    if (options.coastline !== false && lo < 0 && hi > 0) {
      const d = lines(contourLines(grid,[0])[0].lines)
      if (d) {body.push(layer('coastline','Coastline',`<path d="${d}"/>`, ` fill="none" stroke="#0b2236" stroke-opacity=".75" stroke-width="${num(Math.max(.5,sphere/420))}" stroke-linejoin="round"`)); coast = true}
    }

    // Graticule and antimeridian.
    let graticuleLines = 0
    if (options.graticule) {
      const o = typeof options.graticule === 'object' ? options.graticule : {}
      const stepDeg = o.stepDeg ?? 30
      if (!(stepDeg > 0 && stepDeg <= 90)) throw RangeError('Invalid graticule step')
      const sample = Math.max(.25, Math.min(2, 180/Math.max(90,sphere)))
      const meridian = (lon: number) => {const l: Position[] = []; for (let a = -90; a < 90; a += sample) l.push([lon,a]); l.push([lon,90]); return l}
      const parallel = (lat: number) => {const l: Position[] = []; for (let a = -180; a < 180; a += sample) l.push([a,lat]); l.push([180,lat]); return l}
      let d = ''
      for (let lon = -180 + stepDeg; lon < 180 - 1e-9; lon += stepDeg) {d += globe.line(meridian(lon)); graticuleLines++}
      for (let lat = -90 + stepDeg; lat < 90 - 1e-9; lat += stepDeg) {d += globe.line(parallel(lat)); graticuleLines++}
      const w = num(Math.max(.4, sphere/700))
      let inner = d ? `<path id="graticule-lines" d="${d}"/>` : ''
      const dateLine = globe.line(meridian(180))
      if (o.antimeridian !== false && dateLine) inner += `<path id="antimeridian" stroke="#ffcf5a" stroke-opacity=".85" stroke-dasharray="${num(sphere/60)} ${num(sphere/120)}" d="${dateLine}"/>`
      else if (dateLine) inner += `<path d="${dateLine}"/>`
      graticuleLines++
      body.push(layer('graticule','Graticule',inner, ` fill="none" stroke="#e8f1ff" stroke-opacity=".45" stroke-width="${w}"`))
    }

    // Limb: the rim light of the raster as a radial gradient over the disc.
    if (options.limb !== false) {
      const stops: string[] = [], sun = light.rim.base + light.rim.sun*.3
      for (const u of [0,.5,.7,.8,.86,.9,.93,.95,.97,.98,.99,1]) {
        const depth = Math.sqrt(Math.max(0,1-u*u)), a = Math.min(1,(1-depth)**light.rim.power*sun)
        stops.push(`<stop offset="${u}" stop-color="${hex(light.rim.color[0] << 16 | light.rim.color[1] << 8 | light.rim.color[2])}" stop-opacity="${num(a,3)}"/>`)
      }
      defs.push(`<radialGradient id="rim" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${R}">${stops.join('')}</radialGradient>`)
      body.push(layer('limb','Limb',`<circle cx="${num(cx)}" cy="${num(cy)}" r="${R}" fill="url(#rim)"/>`))
    }

    const planetStart = background === 'space' ? 1 : 0
    const planet = body.slice(planetStart).join('')
    const meta = {generator: 'orbcraft planetSvg', projection: 'orthographic', frame, center: [shot.longitude, shot.latitude],
      radiusM: r.radiusM, seaLevelM: r.seaLevelM, palette: r.palette, source: scene.source, sourceId: scene.sourceId ?? null,
      data: scene.data ?? null, grid: {segments: n, step: p.step}, contourIntervalM: interval || null, classes}
    const title = options.title ?? `Planet (${r.palette}), orthographic view of ${num(shot.longitude,3)}°, ${num(shot.latitude,3)}°`
    const css = '#contours .minor{stroke:#1d1a14;stroke-opacity:.22;stroke-width:' + num(Math.max(.3,sphere/1400),3) +
      '}#contours .index{stroke:#1d1a14;stroke-opacity:.4;stroke-width:' + num(Math.max(.5,sphere/700),3) + '}#contours .depth{stroke:#dff3ff;stroke-opacity:.16}'
    const text = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<title>${esc(title)}</title><desc>Vector map from an Orbcraft production scene; ${scene.data ?? scene.source} data. Layers: terrain classes, shading, contours, coastline, graticule.</desc>` +
      `<metadata id="orbcraft">${esc(JSON.stringify(meta))}</metadata>` +
      `<style>${css}</style><defs>${defs.join('')}</defs>` +
      (planetStart ? body[0] : '') +
      `<g id="planet" clip-path="url(#disc)" fill-rule="evenodd">${planet}</g></svg>\n`
    const size = new TextEncoder().encode(text).length
    return {text, size, stats: {classes: areas.length + 1, shadeLayers, contourLines: contourCount, coastline: coast,
      graticuleLines, missingNodes: missing, subpaths: globe.stats.subpaths, points: globe.stats.points,
      droppedRings: globe.stats.dropped, hiddenRings: globe.stats.hidden}}
  }
}
