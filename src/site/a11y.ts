// 0.49 ui: accessibility smoke checks of the site kit. `a11y` runs the audit of `./react/a11y` (WCAG 2.2 AA rules,
// local, no axe-core) on each page, in each colour scheme asked for; `contrast` is its text-contrast rule alone;
// `keyboard` walks the page with Tab and Shift+Tab: the focus enters the page (the skip link first when there is one),
// every stop is on screen and shows a focus indicator, Tab never sticks, Shift+Tab goes back. They are SmokeChecks for
// `runSmoke` (`SMOKE_CHECKS.a11y()` …) and functions a site's own Playwright test can call. Node side only; the audit
// itself runs in the page.

import {a11yAuditSource, type A11yAuditOptions, type A11yFinding, type A11yImpact, type A11yReport} from '../react/a11y/audit'
import type {SmokeCheck, SmokePage} from './smoke'

/** What the checks need of a page beyond `SmokePage`: an expression to evaluate and, for the schemes, media emulation. */
interface AuditablePage {
  evaluate(expression: string): Promise<unknown>
  emulateMedia?(options: {colorScheme?: 'light' | 'dark' | 'no-preference' | null; reducedMotion?: 'reduce' | 'no-preference' | null}): Promise<void>
}

const IMPACTS: readonly A11yImpact[] = ['minor', 'moderate', 'serious', 'critical']

/** Runs the audit in a page (Playwright's or any with `evaluate(expression)`), in its present colour scheme. */
export async function auditPage(page: AuditablePage | SmokePage, options: A11yAuditOptions = {}): Promise<A11yReport> {
  return await (page as AuditablePage).evaluate(a11yAuditSource(options)) as A11yReport
}

export interface A11yCheckOptions extends A11yAuditOptions {
  /**
   * The colour schemes to audit in (`page.emulateMedia({colorScheme})`), each a pass of its own; the page's scheme is
   * put back after. Default: as the page is.
   */
  schemes?: readonly ('light' | 'dark')[]
  /** Findings below this impact are not problems (they are still in `onReport`). Default 'moderate': all but 'minor'. */
  minImpact?: A11yImpact
  /** Findings to accept, by rule (`'heading-order'`) or `rule selector` text (`'color-contrast .legend'`). */
  allow?: readonly string[]
  /** Called with each report (one per scheme), for a site that keeps them. */
  onReport?(report: A11yReport, context: {scheme: 'light' | 'dark' | null; path: string; viewport: string}): void
}

const line = (finding: A11yFinding) => `${finding.rule} (${finding.impact}, ${finding.wcag.join(' ')}): ${finding.message} at ${finding.selector}`

/** The audit as a smoke check: each violation at `minImpact` or above, not allowed, is a problem. */
export function a11yCheck(options: A11yCheckOptions = {}): SmokeCheck {
  const {schemes, minImpact = 'moderate', allow = [], onReport, ...audit} = options
  const floor = IMPACTS.indexOf(minImpact)
  const allowed = (finding: A11yFinding) => allow.some(rule => rule === finding.rule || (rule.startsWith(finding.rule + ' ') && finding.selector.includes(rule.slice(finding.rule.length + 1))))
  return {
    name: audit.rules?.length === 1 ? audit.rules[0] : 'a11y',
    async run(page, visit) {
      const target = page as unknown as AuditablePage
      const problems: string[] = []
      const passes: ('light' | 'dark' | null)[] = schemes?.length ? [...schemes] : [null]
      if (passes[0] !== null && !target.emulateMedia) return ['the page cannot emulate a colour scheme (emulateMedia)']
      try {
        for (const scheme of passes) {
          if (scheme) await target.emulateMedia!({colorScheme: scheme})
          // Two frames for the scheme's styles to apply.
          if (scheme) await target.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
          const report = await auditPage(target, audit)
          onReport?.(report, {scheme, path: visit.route.path, viewport: visit.viewport})
          for (const finding of report.violations) {
            if (IMPACTS.indexOf(finding.impact) < floor || allowed(finding)) continue
            problems.push((scheme ? `[${scheme}] ` : '') + line(finding))
          }
        }
      } finally {if (passes[0] !== null) await target.emulateMedia!({colorScheme: null})}
      return problems
    },
  }
}

/** Text contrast alone (1.4.3), in light and dark by default. */
export function contrastCheck(options: Omit<A11yCheckOptions, 'rules'> = {}): SmokeCheck {
  return {...a11yCheck({schemes: ['light', 'dark'], ...options, rules: ['color-contrast']}), name: 'contrast'}
}

export interface KeyboardCheckOptions {
  /** Tab presses at most. Default 40. */
  maxTabs?: number
  /**
   * The first stop must be the skip link: true for any link whose text has 'skip' or '跳' (or `.oc-shell-skip`), a
   * selector for one of the site's own, false for no such rule. Default true.
   */
  skipLink?: boolean | string
  /** Stops to leave out of the indicator test (a map canvas that draws its own focus), by selector. */
  ignore?: readonly string[]
  /** Fewer stops than this is a problem (a page whose controls cannot be reached). Default 1. */
  minStops?: number
}

/** In the page: the focused element, whether it is on screen and shows a focus indicator. */
function focusState(ignore: string[]): {key: number; path: string; tag: string; text: string; onScreen: boolean; indicator: boolean; ignored: boolean; hidden: boolean} | null {
  const element = document.activeElement as HTMLElement | null
  if (!element || element === document.body || element === document.documentElement) return null
  // Stops are told apart by the element itself: two checkboxes of a list have the same path and no text.
  const store = window as unknown as {__ocStops?: WeakMap<Element, number>; __ocStopCount?: number}
  const keys = store.__ocStops ??= new WeakMap()
  if (!keys.has(element)) keys.set(element, store.__ocStopCount = (store.__ocStopCount ?? 0) + 1)
  const describe = (at: Element) => at.tagName.toLowerCase() + (at.id ? '#' + at.id : '') + [...at.classList].slice(0, 2).map(name => '.' + name).join('')
  const path: string[] = []
  for (let at: Element | null = element; at && path.length < 3; at = at.parentElement) path.unshift(describe(at))
  const box = element.getBoundingClientRect()
  const onScreen = box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
  const shows = (at: Element) => {
    const style = getComputedStyle(at)
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1
    return outline || (style.boxShadow !== 'none' && style.boxShadow !== '')
  }
  let indicator = false
  for (let at: Element | null = element, depth = 0; at && depth < 4 && !indicator; at = at.parentElement, depth++) indicator = shows(at)
  const ignored = ignore.some(selector => {try {return !!element.closest(selector)} catch {return false}})
  return {key: keys.get(element)!, path: path.join(' > '), tag: element.tagName, text: (element.textContent ?? '').trim().slice(0, 40), onScreen, indicator, ignored, hidden: !!element.closest('[aria-hidden="true"]')}
}

/**
 * Walks the page with the keyboard (interacts: it runs after the `ready` screenshot): Tab from the top of the page up
 * to `maxTabs` times, then Shift+Tab once. A problem for: no stop at all, a first stop that is not the skip link, a
 * stop off screen or without an outline or shadow (2.4.7, 2.4.11), a stop inside `aria-hidden`, the focus staying on
 * one element for three presses (2.1.2), and Shift+Tab not going back.
 */
export function keyboardCheck(options: KeyboardCheckOptions = {}): SmokeCheck {
  const {maxTabs = 40, skipLink = true, ignore = [], minStops = 1} = options
  return {
    name: 'keyboard', interacts: true,
    async run(page) {
      const problems: string[] = []
      const target = page as unknown as SmokePage & AuditablePage
      await target.evaluate('(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); window.scrollTo(0, 0) })()')
      const stops: NonNullable<ReturnType<typeof focusState>>[] = []
      let firstIsSkip: boolean | null = null
      let same = 0
      for (let i = 0; i < maxTabs; i++) {
        await page.keyboard.press('Tab')
        const state = await page.evaluate(focusState, [...ignore])
        if (!state) {if (stops.length) break; continue} // past the last control: the focus left the page
        const last = stops[stops.length - 1]
        if (last && last.key === state.key) {
          if (++same >= 2) {problems.push(`Tab stays on ${state.path} (a keyboard trap)`); break}
          continue
        }
        same = 0
        if (stops.some(stop => stop.key === state.key)) break // round the page once
        if (!stops.length && typeof skipLink === 'string') firstIsSkip = Boolean(await target.evaluate(`!!document.activeElement && document.activeElement.matches(${JSON.stringify(skipLink)})`))
        stops.push(state)
      }
      if (stops.length < minStops) problems.push(`${stops.length} Tab stops, expected at least ${minStops}`)
      if (stops.length && skipLink) {
        const first = stops[0]
        const ok = typeof skipLink === 'string' ? firstIsSkip === true : first.tag === 'A' && (/skip|跳/i.test(first.text) || first.path.includes('oc-shell-skip'))
        if (!ok) problems.push(`the first Tab stop is ${first.path} "${first.text}", not a skip link`)
      }
      for (const stop of stops) {
        if (stop.ignored) continue
        if (stop.hidden) problems.push(`Tab stop ${stop.path} is inside aria-hidden`)
        if (!stop.onScreen) problems.push(`Tab stop ${stop.path} "${stop.text}" is off screen when focused`)
        if (!stop.indicator) problems.push(`Tab stop ${stop.path} "${stop.text}" shows no focus outline or shadow`)
      }
      if (stops.length >= 2) {
        const before = await page.evaluate(focusState, [...ignore])
        await page.keyboard.press('Shift+Tab')
        const after = await page.evaluate(focusState, [...ignore])
        if (before && after && before.key === after.key) problems.push(`Shift+Tab does not leave ${before.path}`)
      }
      return problems
    },
  }
}
