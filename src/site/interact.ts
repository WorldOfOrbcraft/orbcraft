// A smoke check of a map's interaction (0.19.0, #128): taps pick what the browser hits, a drag and the wheel move the
// map without changing the selection, and a projection switch redraws it. serina, nirn, teyvat, dune and arda each wrote
// this in their site.config.mjs (30–50 lines); here it is one configurable check. Node only: it drives the page through
// Playwright and reads it with small functions run in the page.
//
// How it sees a change: a fingerprint of the map — the pixels of a canvas (through a 2D copy, so WebGL is read too),
// or the markup of an SVG or any other element — taken before and after each step. Extension points: `hit` says what a
// tap at a point should pick (default for an SVG map: the `<title>` of the shape the browser hits there), and
// `steps` adds the site's own steps, run in order after the built-in ones.

import type {SmokeCheck, SmokePage, SmokeVisit} from './smoke'
import {interactionStepName, runInteractionStep, type InteractionPage, type InteractionStep} from '../perf/steps'

export interface MapInteractionOptions {
  /** The map: a canvas, an SVG or an element holding one (its canvas is read when it has one). Default `canvas`. */
  map?: string
  /**
   * The element whose text names the selected feature (`.map-card h2`); without it taps are not checked. No element (or
   * empty text) means nothing is selected.
   */
  selection?: string
  /** Clicked first, when present, to clear a selection the route opened with (`.map-card .close`). */
  close?: string
  /** Where to tap, as fractions of the map's box. Default the middle, `[[0.5, 0.5]]`. */
  taps?: readonly (readonly [number, number])[]
  /**
   * What a tap at a point should select: `'svg-title'` (the default for an SVG map: the `<title>` of the shape the
   * browser hits, or nothing), a function of the page and the point in page pixels, or null to require only that some
   * tap selects something (the default for a canvas, which the browser cannot hit-test).
   */
  hit?: 'svg-title' | null | ((page: SmokePage, x: number, y: number) => Promise<string | null> | string | null)
  /** At least one tap must select something. Default true when `selection` is given. */
  requirePick?: boolean
  /** A drag from the middle by this many pixels; false for none. Default `{dx: 120, dy: 40}`. */
  drag?: false | {dx: number; dy: number}
  /** A wheel turn by this delta (negative zooms in on most maps); false for none. Default -400. */
  wheel?: false | number
  /** A drag or a wheel turn must not change the selection. Default true. */
  keepSelection?: boolean
  /** Each value of this `<select>` (by selector) is chosen in turn and must redraw the map. */
  projection?: {select: string; values: readonly string[]}
  /** Time for inertia, animated zoom and redraws after each step, milliseconds. Default 500. */
  settleMs?: number
  /**
   * Further steps of the site's own, after the built-in ones: functions that return problems or throw, or (0.20.0)
   * step descriptions of ./perf/steps (`{kind: 'wheel', deltaY: -120, ticks: 3}`), each of which must change the map
   * (and keep the selection, as a drag does) — the same descriptions `measurePages({interactions})` times.
   */
  steps?: readonly (((page: SmokePage, context: MapInteractionContext) => Promise<readonly string[] | void> | readonly string[] | void) | InteractionStep)[]
}

export interface MapInteractionContext {
  visit: SmokeVisit
  /** The map's box in page pixels. */
  box: {x: number; y: number; width: number; height: number}
  /** The map's fingerprint now. */
  fingerprint(): Promise<string>
  /** The selected feature's name now, or null. */
  selected(): Promise<string | null>
  settle(): Promise<void>
}

/** In the page: a fingerprint of the map element — sampled pixels of its canvas, or its markup — as a short hash. */
function fingerprintIn(at: string): string {
  const element = document.querySelector(at)
  if (!element) return 'missing'
  const canvas = element instanceof HTMLCanvasElement ? element : element.querySelector('canvas')
  let hash = 0x811c9dc5
  const mix = (value: number) => { hash ^= value; hash = Math.imul(hash, 0x01000193) >>> 0 }
  if (canvas && canvas.width && canvas.height) {
    const copy = document.createElement('canvas')
    copy.width = Math.min(canvas.width, 256); copy.height = Math.min(canvas.height, 256)
    const context = copy.getContext('2d')!
    context.drawImage(canvas, 0, 0, copy.width, copy.height)
    const data = context.getImageData(0, 0, copy.width, copy.height).data
    for (let i = 0; i < data.length; i += 4) mix((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
    return 'c' + hash.toString(36)
  }
  const text = element.outerHTML
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i))
  return 'h' + hash.toString(36) + ':' + text.length
}
/** In the page: the selection's text, trimmed, or null when there is none. */
function selectedIn(at: string): string | null {
  const text = document.querySelector(at)?.textContent?.trim()
  return text ? text : null
}
/** In the page: whether the map is an SVG (or holds one and no canvas). */
function isSvgIn(at: string): boolean {
  const element = document.querySelector(at)
  if (!element) return false
  if (element instanceof SVGElement) return true
  return !element.querySelector('canvas') && !!element.querySelector('svg')
}
/** In the page: the `<title>` of the SVG shape the browser hits at a point (its own or its nearest group's), or null. */
function svgTitleIn([x, y]: [number, number]): string | null {
  for (let element = document.elementFromPoint(x, y); element && element instanceof SVGElement; element = element.parentElement) {
    const title = Array.from(element.children).find(child => child.tagName.toLowerCase() === 'title')
    if (title) return title.textContent?.trim() || null
    if (element.tagName.toLowerCase() === 'svg') break
  }
  return null
}

/**
 * The check (`interacts: true`, so it runs after a route's `ready` screenshot). Returns the problems found: a tap that
 * picks other than the browser's hit, no tap picking anything, a drag or wheel turn that leaves the map as it was or
 * changes the selection, a projection that does not redraw.
 *
 * ```js
 * smoke: {routes: [{path: '/', mark: 'map-drawn', checks: [mapInteraction({map: 'svg.map', selection: '.info h2',
 *   taps: [[0.5, 0.3], [0.45, 0.5]], projection: {select: 'select.projection', values: ['mollweide', 'orthographic']}})]}]}
 * ```
 */
export function mapInteraction(options: MapInteractionOptions = {}): SmokeCheck {
  const map = options.map ?? 'canvas'
  const settleMs = options.settleMs ?? 500
  return {name: 'map-interaction', interacts: true, async run(page: SmokePage, visit: SmokeVisit) {
    const problems: string[] = []
    const handle = page.locator(map).first()
    const box = await handle.boundingBox({timeout: visit.timeoutMs}).catch(() => null)
    if (!box || !box.width || !box.height) return [`no visible ${map}`]
    const fingerprint = (): Promise<string> => page.evaluate(fingerprintIn, map)
    const selected = (): Promise<string | null> => options.selection ? page.evaluate(selectedIn, options.selection) : Promise.resolve(null)
    const settle = () => page.waitForTimeout(settleMs)
    const context: MapInteractionContext = {visit, box, fingerprint, selected, settle}
    if (options.close && await page.locator(options.close).first().isVisible().catch(() => false)) {
      await page.locator(options.close).first().click({timeout: 2000}).catch(() => {})
      await settle()
    }

    if (options.selection) {
      const svg = await page.evaluate(isSvgIn, map)
      const hit = options.hit === undefined ? (svg ? 'svg-title' : null) : options.hit
      let any = false
      for (const [fx, fy] of options.taps ?? [[0.5, 0.5]]) {
        const x = box.x + box.width * fx, y = box.y + box.height * fy
        const expected = hit === 'svg-title' ? await page.evaluate(svgTitleIn, [x, y]) : hit ? await hit(page, x, y) : undefined
        await page.mouse.click(x, y)
        let shown: string | null
        if (expected === undefined) { await settle(); shown = await selected() } else {
          // The selection shows the expected name within the settling time; otherwise what it shows then.
          try {
            await page.waitForFunction(([at, want]: [string, string | null]) => {
              const text = document.querySelector(at)?.textContent?.trim()
              return (text ? text : null) === want
            }, [options.selection, expected], {timeout: settleMs, polling: 50})
          } catch {}
          shown = await selected()
          if (shown !== expected) problems.push(`tap at ${fx},${fy} selected ${JSON.stringify(shown)}, the browser hits ${JSON.stringify(expected)}`)
        }
        any ||= shown !== null
      }
      if (!any && (options.requirePick ?? true)) problems.push(`no tap selected anything (${options.selection})`)
    }

    const keep = options.keepSelection ?? true
    const moved = async (label: string, step: () => Promise<void>) => {
      const before = await fingerprint(), selection = await selected()
      await step()
      await settle()
      if (await fingerprint() === before) problems.push(`${label} did not change the map`)
      if (keep && options.selection && await selected() !== selection) problems.push(`${label} changed the selection`)
    }
    const page_ = page as unknown as InteractionPage, stepContext = {box}
    const drag = options.drag === undefined ? {dx: 120, dy: 40} : options.drag
    if (drag) await moved('a drag', () => runInteractionStep(page_, {kind: 'drag', by: drag}, stepContext))
    const wheel = options.wheel === undefined ? -400 : options.wheel
    if (wheel !== false) await moved('a wheel turn', () => runInteractionStep(page_, {kind: 'wheel', deltaY: wheel}, stepContext))
    if (options.projection) {
      for (const value of options.projection.values) {
        const before = await fingerprint()
        try { await runInteractionStep(page_, {kind: 'select', select: options.projection.select, value}, stepContext) } catch (error) {
          problems.push(`projection ${value}: ${String((error as Error)?.message ?? error).split('\n')[0]}`); continue
        }
        await settle()
        if (await fingerprint() === before) problems.push(`projection ${value} did not redraw the map`)
      }
    }
    for (const step of options.steps ?? []) {
      if (typeof step === 'function') { for (const problem of await step(page, context) ?? []) problems.push(problem); continue }
      const name = interactionStepName(step)
      try { await moved(name, () => runInteractionStep(page_, step, stepContext)) } catch (error) {
        problems.push(`${name}: ${String((error as Error)?.message ?? error).split('\n')[0]}`)
      }
    }
    return problems
  }}
}
