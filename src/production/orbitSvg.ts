import {lcg} from '../core/random'

/**
 * Editable orbit-scene SVG from plain structures: no DOM, no application data, no heavy dependency.
 *
 * Callers project their own scene first. Every position and size is in output pixels (x right, y down), `depth` only
 * orders bodies (larger is nearer the viewer) and colours are hex. The result is vector paths, gradients and named
 * groups, with no script, external reference, text label or embedded bitmap. It is an editable illustration of the
 * view, not a pixel copy of a rendered frame: surface texture, atmosphere, light scattering and trails are not drawn.
 */

/** One hexagonal tile of an assembled world, in output pixels. `radius` is the hexagon circumradius. */
export interface OrbitSvgTile {
  x: number
  y: number
  radius: number
  color: string
  accent: string
  shadow: string
  /** Facet orientation in sixth-turns. Does not rotate the outline, which is hexagonal at every value. */
  turn?: number
  /** Extra facet rotation in radians. */
  angle?: number
}

export type OrbitSvgBodyKind = 'world' | 'star' | 'fragment'

export interface OrbitSvgBody {
  x: number
  y: number
  /** Disc radius in output pixels. */
  radius: number
  /** Nearer is larger. Only the drawing order of the same layer depends on it. */
  depth?: number
  color: string
  accent: string
  shadow: string
  /** `world` is a shaded disc, `star` adds a glow without a dark limb, `fragment` is an irregular rock. Default `world`. */
  kind?: OrbitSvgBodyKind
  /** Draw a tilted ring band around a `world` or `star`. */
  rings?: boolean
  /** Rotation of a `fragment` in radians. */
  angle?: number
  /** Whole-body opacity, 0 to 1. */
  opacity?: number
  /** Direction towards the light in output space (x right, y down, z towards the viewer). Default: upper left. */
  light?: readonly [number, number, number]
  /** Seeds the outline of a `fragment`, so the same piece keeps the same shape. */
  seed?: number
  /** Tiles of an assembled world. When present they replace the shaded disc. */
  tiles?: readonly OrbitSvgTile[]
}

export interface OrbitSvgForecast {
  /** Polyline in output pixels. Fewer than two points draw nothing. */
  points: readonly (readonly [number, number])[]
  /** `#rgb`, `#rrggbb` or `#rrggbbaa`. */
  color: string
  /** Stroke width in pixels. Default 1. */
  width?: number
  /** Dash lengths in pixels, or `null` for a solid line. Default `[3, 7]`. */
  dash?: readonly number[] | null
}

export interface OrbitSvgInput {
  width: number
  height: number
  title?: string
  description?: string
  /** Flat backdrop colour. Omit for a transparent image. */
  background?: string
  bodies?: readonly OrbitSvgBody[]
  /** Free hexagonal tiles that are not part of a body. */
  cells?: readonly OrbitSvgTile[]
  forecasts?: readonly OrbitSvgForecast[]
}

export interface OrbitSvgOptions {
  /** Leave out items wholly outside the image. Default true. */
  cull?: boolean
}

export const orbitSvgLimits = {
  maxSize: 16384,
  maxBodies: 8192,
  maxTiles: 32768,
  maxForecasts: 4096,
  maxForecastPoints: 200000,
  maxBytes: 16 * 1024 * 1024,
} as const

const namespace = 'http://www.w3.org/2000/svg'
const hexColour = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i
const illegal = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
const entities: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}
const xmlText = (value: string) => value.replace(illegal, '').replace(/[&<>"]/g, match => entities[match] ?? match)

function num(value: number, digits = 2): string {
  const scale = 10 ** digits
  const rounded = Math.round(value * scale) / scale
  return Object.is(rounded, -0) ? '0' : String(rounded)
}
function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
  return value
}
function positive(value: unknown, name: string): number {
  const n = finite(value, name)
  if (n <= 0) throw new RangeError(`${name} must be positive`)
  return n
}

interface Paint {rgb: string; alpha: number}
function parseSvgPaint(value: unknown, name: string): Paint {
  if (typeof value !== 'string' || !hexColour.test(value)) throw new RangeError(`${name} must be a hex colour`)
  let digits = value.slice(1).toLowerCase()
  if (digits.length <= 4) digits = [...digits].map(ch => ch + ch).join('')
  return {rgb: '#' + digits.slice(0, 6), alpha: digits.length === 8 ? parseInt(digits.slice(6), 16) / 255 : 1}
}
const opacityAttribute = (name: string, alpha: number) => alpha < 1 ? ` ${name}="${num(alpha, 3)}"` : ''
const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

/** A deduplicated set of `<defs>` gradients: equal paints share one element. */
class Defs {
  private readonly elements = new Map<string, {id: string; markup: string}>()
  /** Return the id of the gradient with this definition, creating it on first use. */
  use(kind: 'radialGradient' | 'linearGradient', attributes: string, stops: string): string {
    const key = `${kind}|${attributes}|${stops}`
    const known = this.elements.get(key)
    if (known) return known.id
    const id = `orbit-${kind === 'radialGradient' ? 'radial' : 'linear'}-${this.elements.size + 1}`
    this.elements.set(key, {id, markup: `<${kind} id="${id}"${attributes}>${stops}</${kind}>`})
    return id
  }
  toString() { return this.elements.size ? `<defs>${[...this.elements.values()].map(item => item.markup).join('')}</defs>` : '' }
}
const stop = (offset: number, colour: string, alpha = 1) =>
  `<stop offset="${num(offset, 3)}" stop-color="${colour}"${opacityAttribute('stop-opacity', alpha)}/>`

interface Surface {color: Paint; accent: Paint; shadow: Paint}
function surface(item: {color: unknown; accent: unknown; shadow: unknown}, name: string): Surface {
  return {color: parseSvgPaint(item.color, `${name}.color`), accent: parseSvgPaint(item.accent, `${name}.accent`), shadow: parseSvgPaint(item.shadow, `${name}.shadow`)}
}

function discGradient(defs: Defs, s: Surface, light: readonly [number, number, number] | undefined, star: boolean): string {
  let fx = -0.4, fy = -0.46
  if (light) {
    const [lx, ly, lz] = [finite(light[0], 'light[0]'), finite(light[1], 'light[1]'), finite(light[2], 'light[2]')]
    const total = Math.hypot(lx, ly, lz), lateral = Math.hypot(lx, ly)
    if (total > 1e-9) {
      // A light facing the viewer puts the highlight at the centre; a grazing light moves it towards the limb.
      const reach = 0.61 * lateral / total
      fx = lateral > 1e-9 ? lx / lateral * reach : 0
      fy = lateral > 1e-9 ? ly / lateral * reach : 0
    }
  }
  const attributes = ` cx="${num(.5 + fx * .2, 3)}" cy="${num(.5 + fy * .2, 3)}" r="0.6" fx="${num(.5 + fx / 2, 3)}" fy="${num(.5 + fy / 2, 3)}"`
  const stops = star
    ? stop(0, s.accent.rgb) + stop(.42, s.color.rgb) + stop(1, s.shadow.rgb)
    : stop(0, s.accent.rgb) + stop(.4, s.color.rgb) + stop(.86, s.shadow.rgb) + stop(1, '#060910')
  return defs.use('radialGradient', attributes, stops)
}
/** A circle-filling glow: `alpha` up to the `solid` fraction of the radius, then fading to nothing at the rim. */
function glowGradient(defs: Defs, colour: Paint, solid: number, alpha: number): string {
  return defs.use('radialGradient', '', stop(solid, colour.rgb, alpha * colour.alpha) + stop(1, colour.rgb, 0))
}
function rockGradient(defs: Defs, s: Surface): string {
  return defs.use('linearGradient', ' x1="0.4" y1="0" x2="0.65" y2="1"',
    stop(0, s.accent.rgb) + stop(.32, s.color.rgb) + stop(.9, s.shadow.rgb) + stop(1, '#141f30'))
}

const hexAngle = (i: number) => (i + .5) * Math.PI / 3
const polygon = (points: readonly (readonly [number, number])[]) =>
  'M' + points.map(([x, y]) => `${num(x)} ${num(y)}`).join('L') + 'Z'

/** Light and dark rim facets of a hexagon, as two paths with a deterministic look for a given seed. */
function facets(x: number, y: number, r: number, turn: number, seed: number): string {
  if (r <= 4) return ''
  const random = lcg(seed)
  const lip = .6 + .17 * random()
  const ring = Array.from({length: 6}, (_, i) => [Math.cos(hexAngle(i)) * r, Math.sin(hexAngle(i)) * r] as const)
  const lit: string[] = [], dark: string[] = []
  for (let i = 0; i < 6; ++i) {
    const a = ring[i]!, b = ring[(i + 1) % 6]!
    const quad = polygon([a, b, [b[0] * lip, b[1] * lip], [a[0] * lip, a[1] * lip]])
    ;(i > 1 && i < 5 ? lit : dark).push(quad)
  }
  const place = `translate(${num(x)} ${num(y)})${turn === 0 ? '' : ` rotate(${num(turn * 180 / Math.PI, 2)})`}`
  return `<path data-part="facet-light" d="${lit.join('')}" fill="#f0faff" fill-opacity="0.18" transform="${place}"/>` +
    `<path data-part="facet-shade" d="${dark.join('')}" fill="#01060e" fill-opacity="0.4" transform="${place}"/>`
}

function tileMarkup(defs: Defs, tile: OrbitSvgTile, name: string, index: number): string {
  const x = finite(tile.x, `${name}.x`), y = finite(tile.y, `${name}.y`), r = positive(tile.radius, `${name}.radius`)
  const s = surface(tile, name)
  const outline = polygon(Array.from({length: 6}, (_, i) => [x + Math.cos(hexAngle(i)) * r * .988, y + Math.sin(hexAngle(i)) * r * .988] as const))
  const id = rockGradient(defs, s)
  const body = `<path d="${outline}" fill="url(#${id})" stroke="${s.accent.rgb}" stroke-opacity="0.69" stroke-width="${num(Math.min(.08 * r, 1.3), 3)}" stroke-linejoin="round"/>`
  const turn = (tile.turn ?? 0) * Math.PI / 3 + (tile.angle ?? 0)
  return `<g data-kind="tile">${body}${facets(x, y, r * .988, turn, Math.imul(index + 1, 8171) >>> 0)}</g>`
}

function ringMarkup(body: OrbitSvgBody, s: Surface, half: 'back' | 'front'): string {
  const r = body.radius, rx = 1.55 * r, ry = .34 * r
  const d = half === 'back' ? `M${num(-rx)} 0A${num(rx)} ${num(ry)} 0 0 1 ${num(rx)} 0` : `M${num(rx)} 0A${num(rx)} ${num(ry)} 0 0 1 ${num(-rx)} 0`
  const accent = s.accent
  return `<path data-part="ring-${half}" d="${d}" transform="translate(${num(body.x)} ${num(body.y)}) rotate(-13.75)" fill="none" stroke="${accent.rgb}" ` +
    `stroke-opacity="${num(.6 * accent.alpha, 3)}" stroke-width="${num(.2 * r, 3)}" stroke-linecap="butt"/>`
}

function bodyMarkup(defs: Defs, body: OrbitSvgBody, name: string, index: number): string {
  const x = finite(body.x, `${name}.x`), y = finite(body.y, `${name}.y`), r = positive(body.radius, `${name}.radius`)
  const kind = body.kind ?? 'world'
  if (kind !== 'world' && kind !== 'star' && kind !== 'fragment') throw new RangeError(`${name}.kind is not supported`)
  const s = surface(body, name)
  const opacity = body.opacity === undefined ? 1 : clamp01(finite(body.opacity, `${name}.opacity`))
  const wrapper = (inner: string) => `<g id="body-${index + 1}" data-kind="${kind}"${opacityAttribute('opacity', opacity)}>${inner}</g>`
  if (kind === 'fragment') {
    const random = lcg(Math.trunc(finite(body.seed ?? index + 1, `${name}.seed`)) >>> 0)
    const angle = finite(body.angle ?? 0, `${name}.angle`)
    const points = Array.from({length: 6}, (_, i) => {
      const radius = (.69 + .4 * random()) * r, a = hexAngle(i) + angle
      return [x + Math.cos(a) * radius, y + Math.sin(a) * radius] as const
    })
    return wrapper(`<path d="${polygon(points)}" fill="url(#${rockGradient(defs, s)})" stroke="${s.accent.rgb}" stroke-opacity="0.69" ` +
      `stroke-width="${num(Math.min(.08 * r, 1.3), 3)}" stroke-linejoin="round"/>`)
  }
  const star = kind === 'star'
  const glow = star ? `<circle data-part="glow" cx="${num(x)}" cy="${num(y)}" r="${num(r * 2.2, 3)}" fill="url(#${glowGradient(defs, s.color, .45, .55)})"/>` : ''
  const back = body.rings ? ringMarkup({...body, x, y, radius: r}, s, 'back') : ''
  const front = body.rings ? ringMarkup({...body, x, y, radius: r}, s, 'front') : ''
  const disc = `<circle data-part="disc" cx="${num(x)}" cy="${num(y)}" r="${num(r, 3)}" fill="url(#${discGradient(defs, s, body.light, star)})"/>`
  return wrapper(glow + back + disc + front)
}

function assemblyMarkup(defs: Defs, body: OrbitSvgBody, name: string, index: number): string {
  const opacity = body.opacity === undefined ? 1 : clamp01(finite(body.opacity, `${name}.opacity`))
  const tiles = (body.tiles ?? []).map((tile, i) => tileMarkup(defs, tile, `${name}.tiles[${i}]`, i)).join('')
  return `<g id="assembly-${index + 1}" data-kind="assembly"${opacityAttribute('opacity', opacity)}>${tiles}</g>`
}

function forecastMarkup(forecast: OrbitSvgForecast, name: string, index: number, width: number, height: number, cull: boolean): string {
  const colour = parseSvgPaint(forecast.color, `${name}.color`)
  const stroke = forecast.width === undefined ? 1 : positive(forecast.width, `${name}.width`)
  const dash = forecast.dash === null ? [] : (forecast.dash ?? [3, 7]).map((n, i) => {
    if (finite(n, `${name}.dash[${i}]`) < 0) throw new RangeError(`${name}.dash must not be negative`)
    return n
  })
  const points = forecast.points.map((point, i) => [finite(point[0], `${name}.points[${i}][0]`), finite(point[1], `${name}.points[${i}][1]`)] as const)
  const margin = cull ? 8 + stroke : Infinity
  const outside = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.max(a[0], b[0]) < -margin || Math.min(a[0], b[0]) > width + margin ||
    Math.max(a[1], b[1]) < -margin || Math.min(a[1], b[1]) > height + margin
  const parts: string[] = []
  let open = false
  for (let i = 1; i < points.length; ++i) {
    const a = points[i - 1]!, b = points[i]!
    if (outside(a, b)) { open = false; continue }
    if (!open) parts.push(`M${num(a[0])} ${num(a[1])}`)
    parts.push(`L${num(b[0])} ${num(b[1])}`)
    open = true
  }
  if (!parts.length) return ''
  return `<path id="forecast-${index + 1}" d="${parts.join('')}" fill="none" stroke="${colour.rgb}"${opacityAttribute('stroke-opacity', colour.alpha)} ` +
    `stroke-width="${num(stroke, 3)}"${dash.length ? ` stroke-dasharray="${dash.map(n => num(n, 3)).join(' ')}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`
}

function visible(x: number, y: number, r: number, width: number, height: number): boolean {
  return !(x + 2 * r < 0 || y + 2 * r < 0 || x - 2 * r > width || y - 2 * r > height)
}

/**
 * Serialise a projected orbit scene. Layers, bottom to top: backdrop, halos, forecasts, discs ordered by `depth`,
 * assembled worlds, fragments, free cells. Throws a `RangeError` for non-finite numbers, bad colours or oversized input.
 */
export function orbitSvg(input: OrbitSvgInput, options: OrbitSvgOptions = {}): string {
  const width = positive(input.width, 'width'), height = positive(input.height, 'height')
  if (width > orbitSvgLimits.maxSize || height > orbitSvgLimits.maxSize) throw new RangeError(`Image side exceeds ${orbitSvgLimits.maxSize}`)
  const bodies = input.bodies ?? [], cells = input.cells ?? [], forecasts = input.forecasts ?? []
  if (bodies.length > orbitSvgLimits.maxBodies) throw new RangeError(`More than ${orbitSvgLimits.maxBodies} bodies`)
  const tileCount = cells.length + bodies.reduce((sum, body) => sum + (body.tiles?.length ?? 0), 0)
  if (tileCount > orbitSvgLimits.maxTiles) throw new RangeError(`More than ${orbitSvgLimits.maxTiles} tiles`)
  if (forecasts.length > orbitSvgLimits.maxForecasts) throw new RangeError(`More than ${orbitSvgLimits.maxForecasts} forecasts`)
  if (forecasts.reduce((sum, forecast) => sum + forecast.points.length, 0) > orbitSvgLimits.maxForecastPoints) {
    throw new RangeError(`More than ${orbitSvgLimits.maxForecastPoints} forecast points`)
  }
  const cull = options.cull ?? true
  const defs = new Defs()
  const indexed = bodies.map((body, index) => ({body, index}))
  const inView = ({body, index}: {body: OrbitSvgBody; index: number}) => {
    const x = finite(body.x, `bodies[${index}].x`), y = finite(body.y, `bodies[${index}].y`), r = positive(body.radius, `bodies[${index}].radius`)
    return !cull || visible(x, y, body.rings ? r * 1.8 : r, width, height)
  }
  const shown = indexed.filter(inView)
  const depthOf = ({body, index}: {body: OrbitSvgBody; index: number}) => finite(body.depth ?? 0, `bodies[${index}].depth`)
  const ordered = shown.slice().sort((a, b) => depthOf(a) - depthOf(b))
  const solid = ordered.filter(({body}) => body.kind !== 'fragment' && !body.tiles?.length)
  const assembled = ordered.filter(({body}) => body.kind !== 'fragment' && !!body.tiles?.length)
  const fragments = ordered.filter(({body}) => body.kind === 'fragment')

  const halos = solid.filter(({body}) => (body.kind ?? 'world') === 'world' && body.radius > 8 && body.radius < 4 * Math.max(width, height)).map(({body, index}) => {
    const s = parseSvgPaint(body.color, `bodies[${index}].color`)
    return `<circle data-part="halo" cx="${num(body.x)}" cy="${num(body.y)}" r="${num(body.radius * 2.3, 3)}" fill="url(#${glowGradient(defs, s, .37, .145)})"/>`
  }).join('')
  const guide = forecasts.map((forecast, i) => forecastMarkup(forecast, `forecasts[${i}]`, i, width, height, cull)).join('')
  const discs = solid.map(({body, index}) => bodyMarkup(defs, body, `bodies[${index}]`, index)).join('')
  const worlds = assembled.map(({body, index}) => assemblyMarkup(defs, body, `bodies[${index}]`, index)).join('')
  const rocks = fragments.map(({body, index}) => bodyMarkup(defs, body, `bodies[${index}]`, index)).join('')
  const free = cells.map((cell, i) => {
    const x = finite(cell.x, `cells[${i}].x`), y = finite(cell.y, `cells[${i}].y`), r = positive(cell.radius, `cells[${i}].radius`)
    return !cull || visible(x, y, r, width, height) ? tileMarkup(defs, cell, `cells[${i}]`, i) : ''
  }).join('')

  const title = xmlText((input.title ?? 'Orbital scene').slice(0, 200))
  const description = input.description === undefined ? '' : `<desc id="orbit-desc">${xmlText(input.description.slice(0, 1000))}</desc>`
  const backdrop = input.background === undefined ? '' : (() => {
    const colour = parseSvgPaint(input.background, 'background')
    return `<rect id="background" width="${num(width, 3)}" height="${num(height, 3)}" fill="${colour.rgb}"${opacityAttribute('fill-opacity', colour.alpha)}/>`
  })()
  const group = (id: string, content: string) => content ? `<g id="${id}">${content}</g>` : ''
  const svg = `<svg xmlns="${namespace}" width="${num(width, 3)}" height="${num(height, 3)}" viewBox="0 0 ${num(width, 3)} ${num(height, 3)}" ` +
    `role="img" aria-labelledby="orbit-title${description ? ' orbit-desc' : ''}"><title id="orbit-title">${title}</title>${description}${defs}${backdrop}` +
    group('halos', halos) + group('forecasts', guide) + group('bodies', discs) + group('assemblies', worlds) + group('fragments', rocks) + group('cells', free) + '</svg>\n'
  if (svg.length > orbitSvgLimits.maxBytes) throw new RangeError(`SVG exceeds ${orbitSvgLimits.maxBytes} bytes`)
  return svg
}
