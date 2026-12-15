// Route flows of the smoke test (0.26.0, stellaris `check-routes`): what a site wrote as a second Playwright script
// beside `runSmoke` — type into a search box, pick a filter, wait for the address to change, reload and find the
// filter kept, press a key, read a value — as data on a route: `SmokeRoute.steps`. Each step is named and timed,
// waits (the expectations poll), and a failing one ends its route's flow with the step's name in the problem.
// Node only, no Playwright import: the page is the structural `FlowPage` that a Playwright page satisfies.

/** A Playwright locator, to the methods flows use. */
export interface FlowLocator {
  first(): FlowLocator
  nth(index: number): FlowLocator
  click(options?: {timeout?: number}): Promise<void>
  hover(options?: {timeout?: number}): Promise<void>
  focus(options?: {timeout?: number}): Promise<void>
  fill(value: string, options?: {timeout?: number}): Promise<void>
  press(key: string, options?: {timeout?: number}): Promise<void>
  selectOption(value: string, options?: {timeout?: number}): Promise<unknown>
  waitFor(options?: {state?: 'attached' | 'detached' | 'visible' | 'hidden'; timeout?: number}): Promise<void>
  count(): Promise<number>
  isVisible(): Promise<boolean>
  inputValue(options?: {timeout?: number}): Promise<string>
  textContent(options?: {timeout?: number}): Promise<string | null>
  getAttribute(name: string, options?: {timeout?: number}): Promise<string | null>
}
/** A Playwright page, to the methods flows use. */
export interface FlowPage {
  locator(selector: string): FlowLocator
  getByRole(role: string, options?: {name?: string | RegExp; exact?: boolean}): FlowLocator
  getByLabel(text: string | RegExp, options?: {exact?: boolean}): FlowLocator
  getByText(text: string | RegExp, options?: {exact?: boolean}): FlowLocator
  getByTestId(id: string): FlowLocator
  url(): string
  title(): Promise<string>
  goto(url: string, options?: {waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number}): Promise<unknown>
  reload(options?: {waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number}): Promise<unknown>
  waitForURL(url: RegExp | string, options?: {timeout?: number}): Promise<void>
  waitForLoadState(state?: 'load' | 'domcontentloaded' | 'networkidle', options?: {timeout?: number}): Promise<void>
  keyboard: {press(key: string): Promise<void>}
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>
  waitForTimeout(ms: number): Promise<void>
}

/**
 * What a step acts on: a CSS selector (a string), or by what a person sees — the ARIA `role` with its accessible
 * `name` (a text contains it, a RegExp matches; `exact` for the whole text), a form control's `label`, a `text`, a
 * `testId`. `nth` picks the n-th match (0-based; `-1` the last); the first match otherwise.
 */
export type SmokeTarget = string | {selector: string; nth?: number} | {role: string; name?: string | RegExp; exact?: boolean; nth?: number}
  | {label: string | RegExp; exact?: boolean; nth?: number} | {text: string | RegExp; exact?: boolean; nth?: number} | {testId: string; nth?: number}

/** What `expect` holds: every given condition at once, polled until it does or `timeoutMs` (default 5000) runs out. */
export interface SmokeExpectation {
  /** The element the `text`, `value`, `attribute`, `count` and `visible` conditions are about. */
  target?: SmokeTarget
  /** The element's text contains this (a string) or matches it (a RegExp). */
  text?: string | RegExp
  /** The element's text does not. */
  notText?: string | RegExp
  /** The value of an input or select equals this (a string) or matches it. */
  value?: string | RegExp
  /** An attribute of the element: its value equals (a string), matches (a RegExp); `null` for none. */
  attribute?: {name: string; value: string | RegExp | null}
  /** How many elements match the target: exactly (a number) or within `min`..`max`. */
  count?: number | {min?: number; max?: number}
  /** The element is (true) or is not (false) visible. */
  visible?: boolean
  /** The address contains this (a string) or matches it (a RegExp). */
  url?: string | RegExp
  /** The address does not. */
  notUrl?: string | RegExp
  /** The document title contains this (a string) or matches it (a RegExp). */
  title?: string | RegExp
  /** The title does not (`Entry unavailable`). */
  notTitle?: string | RegExp
  /** The page does not scroll sideways by more than this many CSS pixels (1 is the usual). */
  noSideScroll?: number
}

interface StepBase {
  /** A name for the report; default from the step. */
  name?: string
  /** Only at these viewports (names of the smoke test's `viewports`): the wheel on the desktop only. */
  viewports?: readonly string[]
  /** Milliseconds the step may take; default the smoke test's `timeoutMs`, `expect` 5000. */
  timeoutMs?: number
}
export type SmokeStep = StepBase & (
  | {kind: 'click' | 'hover' | 'focus'; target: SmokeTarget}
  | {kind: 'fill'; target: SmokeTarget; value: string}
  /** A key on the element (`target`), on the page's focus without one (`'Enter'`, `'+'`, `'Control+K'`). */
  | {kind: 'press'; key: string; target?: SmokeTarget}
  | {kind: 'select'; target: SmokeTarget; value: string}
  /** The element is visible. */
  | {kind: 'wait'; target: SmokeTarget}
  /** The address contains this text or matches this RegExp (a client-side route or a query changed). */
  | {kind: 'waitUrl'; url: string | RegExp}
  /** The page's own load state: `networkidle` after a route change. */
  | {kind: 'idle'; state?: 'load' | 'domcontentloaded' | 'networkidle'}
  | {kind: 'goto'; path: string; waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'}
  | {kind: 'reload'; waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'}
  | ({kind: 'expect'} & SmokeExpectation)
  /** The site's own: the page, and what the smoke test knows of the visit. Throw to fail. */
  | {kind: 'run'; run: (page: FlowPage, visit: {url: string; viewport: string; timeoutMs: number; path: string}) => Promise<void>}
)

/** One step as it ran. */
export interface SmokeStepResult {name: string; ok: boolean; ms: number; error?: string; skipped?: boolean}

const describeTarget = (target: SmokeTarget): string => typeof target === 'string' ? target
  : 'selector' in target ? target.selector : 'role' in target ? `role ${target.role}${target.name === undefined ? '' : ` "${String(target.name)}"`}`
  : 'label' in target ? `label "${String(target.label)}"` : 'text' in target ? `text "${String(target.text)}"` : `test id ${target.testId}`

/** The locator a target stands for (`.first()` unless `nth`). */
export function resolveTarget(page: FlowPage, target: SmokeTarget): FlowLocator {
  let found: FlowLocator, nth: number | undefined
  if (typeof target === 'string') found = page.locator(target)
  else if ('selector' in target) { found = page.locator(target.selector); nth = target.nth }
  else if ('role' in target) { found = page.getByRole(target.role, {...target.name === undefined ? {} : {name: target.name}, ...target.exact === undefined ? {} : {exact: target.exact}}); nth = target.nth }
  else if ('label' in target) { found = page.getByLabel(target.label, target.exact === undefined ? {} : {exact: target.exact}); nth = target.nth }
  else if ('text' in target) { found = page.getByText(target.text, target.exact === undefined ? {} : {exact: target.exact}); nth = target.nth }
  else { found = page.getByTestId(target.testId); nth = target.nth }
  return nth === undefined || nth === 0 ? found.first() : found.nth(nth)
}

const matches = (actual: string, want: string | RegExp, exact: boolean): boolean => typeof want === 'string' ? exact ? actual === want : actual.includes(want) : want.test(actual)
const show = (want: string | RegExp) => typeof want === 'string' ? JSON.stringify(want) : String(want)

/** The first condition of an expectation that does not hold now, as a sentence, or null when all hold. */
export async function unmetExpectation(page: FlowPage, expectation: SmokeExpectation): Promise<string | null> {
  const {target} = expectation
  if (expectation.url !== undefined && !matches(page.url(), expectation.url, false)) return `the address ${page.url()} does not have ${show(expectation.url)}`
  if (expectation.notUrl !== undefined && matches(page.url(), expectation.notUrl, false)) return `the address ${page.url()} has ${show(expectation.notUrl)}`
  if (expectation.title !== undefined || expectation.notTitle !== undefined) {
    const title = await page.title()
    if (expectation.title !== undefined && !matches(title, expectation.title, false)) return `the title ${show(title)} does not have ${show(expectation.title)}`
    if (expectation.notTitle !== undefined && matches(title, expectation.notTitle, false)) return `the title ${show(title)} has ${show(expectation.notTitle)}`
  }
  if (expectation.noSideScroll !== undefined) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth, null)
    if (over > expectation.noSideScroll) return `the page scrolls sideways by ${over}px`
  }
  const needsTarget = expectation.text !== undefined || expectation.notText !== undefined || expectation.value !== undefined || expectation.attribute !== undefined || expectation.count !== undefined || expectation.visible !== undefined
  if (!needsTarget) return null
  if (!target) return 'a condition on an element needs a target'
  const name = describeTarget(target)
  if (expectation.count !== undefined) {
    const raw = typeof target === 'string' ? page.locator(target) : resolveTarget(page, {...(target as object), nth: undefined} as SmokeTarget)
    const total = await (typeof target === 'string' || (target as {nth?: number}).nth === undefined ? raw : raw.first()).count().catch(() => 0)
    const all = typeof target === 'string' ? await page.locator(target).count() : total
    const want = expectation.count
    if (typeof want === 'number' ? all !== want : (want.min !== undefined && all < want.min) || (want.max !== undefined && all > want.max)) return `${name} matches ${all} elements, not ${typeof want === 'number' ? want : `${want.min ?? 0}..${want.max ?? '∞'}`}`
  }
  const element = resolveTarget(page, target)
  if (expectation.visible !== undefined) {
    const visible = await element.isVisible().catch(() => false)
    if (visible !== expectation.visible) return `${name} is ${visible ? '' : 'not '}visible`
  }
  if (expectation.text !== undefined || expectation.notText !== undefined) {
    const text = (await element.textContent({timeout: 250}).catch(() => null)) ?? ''
    if (expectation.text !== undefined && !matches(text, expectation.text, false)) return `${name} has the text ${show(text.slice(0, 80))}, not ${show(expectation.text)}`
    if (expectation.notText !== undefined && matches(text, expectation.notText, false)) return `${name} has the text ${show(expectation.notText)}`
  }
  if (expectation.value !== undefined) {
    const value = await element.inputValue({timeout: 250}).catch(() => null)
    if (value === null || !matches(value, expectation.value, true)) return `${name} has the value ${show(String(value))}, not ${show(expectation.value)}`
  }
  if (expectation.attribute) {
    const value = await element.getAttribute(expectation.attribute.name, {timeout: 250}).catch(() => null), want = expectation.attribute.value
    const ok = want === null ? value === null : value !== null && matches(value, want, true)
    if (!ok) return `${name} has ${expectation.attribute.name}=${show(String(value))}, not ${want === null ? 'none' : show(want)}`
  }
  return null
}

/** Waits until every condition of the expectation holds; throws what did not, after `timeoutMs`. */
export async function expectNow(page: FlowPage, expectation: SmokeExpectation, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const unmet = await unmetExpectation(page, expectation)
    if (unmet === null) return
    if (Date.now() >= end) throw new Error(`expected: ${unmet} (after ${timeoutMs} ms)`)
    await page.waitForTimeout(100)
  }
}

/** A step's name for the report. */
export function stepName(step: SmokeStep, index: number): string {
  if (step.name) return step.name
  switch (step.kind) {
    case 'click': case 'hover': case 'focus': case 'wait': return `${step.kind} ${describeTarget(step.target)}`
    case 'fill': return `fill ${describeTarget(step.target)}`
    case 'select': return `select ${step.value} in ${describeTarget(step.target)}`
    case 'press': return `press ${step.key}${step.target ? ` on ${describeTarget(step.target)}` : ''}`
    case 'waitUrl': return `wait for the address ${show(step.url)}`
    case 'idle': return `wait for ${step.state ?? 'networkidle'}`
    case 'goto': return `go to ${step.path}`
    case 'reload': return 'reload'
    case 'expect': return 'expect'
    default: return `step ${index + 1}`
  }
}

/**
 * Runs a route's steps in order on its page. A step that throws ends the flow: its error is in the result, the steps
 * after it are `skipped`. Resolves to one result per step.
 */
export async function runSmokeSteps(page: FlowPage, steps: readonly SmokeStep[], visit: {url: string; viewport: string; timeoutMs: number; path: string; origin: string}): Promise<SmokeStepResult[]> {
  const results: SmokeStepResult[] = []
  let failed = false
  for (const [index, step] of steps.entries()) {
    const name = stepName(step, index)
    if (step.viewports && !step.viewports.includes(visit.viewport)) { results.push({name, ok: true, ms: 0, skipped: true}); continue }
    if (failed) { results.push({name, ok: false, ms: 0, skipped: true}); continue }
    const started = Date.now(), timeout = step.timeoutMs ?? visit.timeoutMs
    try {
      switch (step.kind) {
        case 'click': await resolveTarget(page, step.target).click({timeout}); break
        case 'hover': await resolveTarget(page, step.target).hover({timeout}); break
        case 'focus': await resolveTarget(page, step.target).focus({timeout}); break
        case 'fill': await resolveTarget(page, step.target).fill(step.value, {timeout}); break
        case 'press': if (step.target) await resolveTarget(page, step.target).press(step.key, {timeout}); else await page.keyboard.press(step.key); break
        case 'select': await resolveTarget(page, step.target).selectOption(step.value, {timeout}); break
        case 'wait': await resolveTarget(page, step.target).waitFor({state: 'visible', timeout}); break
        case 'waitUrl': await page.waitForURL(typeof step.url === 'string' ? new RegExp(step.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : step.url, {timeout}); break
        case 'idle': await page.waitForLoadState(step.state ?? 'networkidle', {timeout}); break
        case 'goto': await page.goto(step.path.startsWith('http') ? step.path : visit.origin.replace(/\/+$/, '') + (step.path.startsWith('/') ? step.path : '/' + step.path), {waitUntil: step.waitUntil ?? 'load', timeout}); break
        case 'reload': await page.reload({waitUntil: step.waitUntil ?? 'load', timeout}); break
        case 'expect': { const {kind, name: _name, viewports: _viewports, timeoutMs, ...expectation} = step; void kind; await expectNow(page, expectation, timeoutMs ?? 5000); break }
        case 'run': await step.run(page, visit); break
      }
      results.push({name, ok: true, ms: Date.now() - started})
    } catch (error) {
      failed = true
      results.push({name, ok: false, ms: Date.now() - started, error: String((error as Error)?.message ?? error).split('\n')[0]})
    }
  }
  return results
}
