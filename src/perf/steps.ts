// Interaction steps described as data (0.20.0, #163): a tap, a drag, a wheel turn, a choice in a `<select>`, a key,
// a click on an element, a wait, or a function of the site's own. The same description drives the smoke test's
// mapInteraction check (./site, which asks that each step changes the map) and the phone measurement of ./perf
// (`measurePages({interactions})`, which times each step from the input to the next painted frame). Node only at run
// time: the steps drive a page through Playwright (any object with its `mouse`, `keyboard`, `locator` and `evaluate`);
// the functions given to `evaluate` run in the page.
//
// Extension points: a step `{run(page, context)}` of the site's own, and `registerInteractionStep(kind, runner)` for a
// new kind of step that any configuration may then name. 0.23.0 (docs/interact-0230.md): touch steps (`touch-tap`,
// `touch-drag`, `touch-pinch`) drive real touch input: through the page's own `touch` driver when it has one, else
// through Chromium's DevTools protocol (`Input.dispatchTouchEvent`); elsewhere they throw rather than pretend. Timing: `startInteractionTiming(page)` before a step and
// `stopInteractionTiming(page)` after it, or `timeInteraction(page, step, context)` for both.

/** A point as fractions of the map's box: `[0.5, 0.5]` is its middle. */
export type BoxPoint = readonly [number, number]

type BuiltinStep =
  | {kind: 'tap'; at?: BoxPoint; name?: string}
  | {kind: 'drag'; from?: BoxPoint; by: {dx: number; dy: number}; /** Pointer moves along the way; default 8. */ moves?: number; name?: string}
  | {kind: 'wheel'; at?: BoxPoint; /** Per notch; negative zooms in on most maps. */ deltaY: number; /** Notches; default 1. */ ticks?: number; name?: string}
  | {kind: 'select'; select: string; value: string; name?: string}
  | {kind: 'press'; key: string; name?: string}
  | {kind: 'click'; selector: string; name?: string}
  | {kind: 'wait'; ms: number; name?: string}
  | {kind: 'touch-tap'; at?: BoxPoint; name?: string}
  | {kind: 'touch-drag'; from?: BoxPoint; by: {dx: number; dy: number}; /** Finger moves along the way; default 8. */ moves?: number; name?: string}
  | {
    kind: 'touch-pinch'; /** The middle of the two fingers; default the middle of the box. */ at?: BoxPoint
    /** The fingers' last distance over their first: above 1 spreads (zooms in on most maps). */ scale: number
    /** CSS pixels between the fingers at the start; default 100. */ distance?: number
    /** Degrees the fingers turn about their middle, clockwise on the screen; default 0. */ turn?: number
    /** Finger moves along the way; default 8. */ moves?: number; name?: string
  }
  | {kind?: undefined; name?: string; run: (page: InteractionPage, context: InteractionContext) => Promise<void> | void}

type RegisteredStep = {kind: string; name?: string; [option: string]: unknown}
export type InteractionStep = BuiltinStep | RegisteredStep

/** What a step needs of a page: the parts of a Playwright `Page` it uses. */
export interface InteractionPage {
  mouse: {
    move(x: number, y: number, options?: {steps?: number}): Promise<void>
    down(): Promise<void>
    up(): Promise<void>
    click(x: number, y: number): Promise<void>
    wheel(dx: number, dy: number): Promise<void>
  }
  keyboard: {press(key: string): Promise<void>}
  locator(selector: string): {first(): {selectOption(value: string, options?: {timeout?: number}): Promise<unknown>; click(options?: {timeout?: number}): Promise<void>; boundingBox(options?: {timeout?: number}): Promise<InteractionBox | null>}}
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>
  waitForTimeout(ms: number): Promise<void>
  /** 0.23.0: a touch driver of the page's own, used by the touch steps before the DevTools protocol. */
  touch?: InteractionTouch
  /** A Playwright page's context: on Chromium the touch steps open a DevTools session through it. */
  context?(): {newCDPSession(page: never): Promise<{send(method: string, params?: object): Promise<unknown>; detach(): Promise<void>}>}
}
/** A finger at a point in page pixels; `id` tells the fingers of a touch apart. */
export interface InteractionTouchPoint {x: number; y: number; id: number}
/**
 * 0.23.0: what drives touch input. `dispatch` takes the fingers that are down after the change (`touchEnd` with none
 * lifts all), as the DevTools protocol's `Input.dispatchTouchEvent` does.
 */
export interface InteractionTouch {
  dispatch(type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: readonly InteractionTouchPoint[]): Promise<void>
}
export interface InteractionBox {x: number; y: number; width: number; height: number}
export interface InteractionContext {
  /** The map's box in page pixels. */
  box: InteractionBox
}
export type InteractionStepRunner<T extends InteractionStep = RegisteredStep> = (page: InteractionPage, step: T, context: InteractionContext) => Promise<void>

const at = (box: InteractionBox, point: BoxPoint | undefined): [number, number] =>
  [box.x + box.width * (point?.[0] ?? 0.5), box.y + box.height * (point?.[1] ?? 0.5)]

function builtin<K extends NonNullable<BuiltinStep['kind']>>(kind: K, run: InteractionStepRunner<Extract<BuiltinStep, {kind: K}>>): [string, InteractionStepRunner] {
  // Dispatch selects the matching payload by kind.
  return [kind, (page, step, context) => run(page, step as Extract<BuiltinStep, {kind: K}>, context)]
}

/** The page's touch driver, else one over a DevTools session (Chromium); `done` closes what was opened. */
async function touchOf(page: InteractionPage): Promise<{touch: InteractionTouch; done(): Promise<void>}> {
  if (page.touch) return {touch: page.touch, done: async () => {}}
  const context = typeof page.context === 'function' ? page.context() : undefined
  if (!context || typeof context.newCDPSession !== 'function') throw new TypeError('Touch steps need a page with a `touch` driver or a Chromium page (DevTools Input.dispatchTouchEvent)')
  // The page is the context's own page (a Playwright `Page`); its type is left open here.
  const session = await context.newCDPSession(page as never)
  return {
    touch: {dispatch: async (type, points) => void await session.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(({x, y, id}) => ({x, y, id}))})},
    done: () => session.detach(),
  }
}
/** Runs touch input, closing the session after it even when it throws. */
async function touching(page: InteractionPage, run: (touch: InteractionTouch) => Promise<void>): Promise<void> {
  const {touch, done} = await touchOf(page)
  try { await run(touch) } finally { await done() }
}
/** The two fingers of a pinch at fraction `t` (0…1) of the way: about `[cx, cy]`, `d` apart at angle `a` (radians). */
function pinchPoints(cx: number, cy: number, d: number, a: number): InteractionTouchPoint[] {
  const hx = Math.cos(a) * d / 2, hy = Math.sin(a) * d / 2
  return [{x: cx - hx, y: cy - hy, id: 1}, {x: cx + hx, y: cy + hy, id: 2}]
}

const RUNNERS = new Map<string, InteractionStepRunner>([
  builtin('tap', async (page, step, {box}) => { const [x, y] = at(box, step.at); await page.mouse.click(x, y) }),
  builtin('drag', async (page, step, {box}) => {
    const [x, y] = at(box, step.from)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + step.by.dx, y + step.by.dy, {steps: step.moves ?? 8})
    await page.mouse.up()
  }),
  builtin('wheel', async (page, step, {box}) => {
    const [x, y] = at(box, step.at)
    await page.mouse.move(x, y)
    for (let tick = 0; tick < (step.ticks ?? 1); tick++) await page.mouse.wheel(0, step.deltaY)
  }),
  builtin('select', async (page, step) => { await page.locator(step.select).first().selectOption(step.value, {timeout: 2000}) }),
  builtin('press', async (page, step) => { await page.keyboard.press(step.key) }),
  builtin('click', async (page, step) => { await page.locator(step.selector).first().click({timeout: 2000}) }),
  builtin('wait', async (page, step) => { await page.waitForTimeout(step.ms) }),
  builtin('touch-tap', (page, step, {box}) => touching(page, async touch => {
    const [x, y] = at(box, step.at)
    await touch.dispatch('touchStart', [{x, y, id: 1}])
    await touch.dispatch('touchEnd', [])
  })),
  builtin('touch-drag', (page, step, {box}) => touching(page, async touch => {
    const [x, y] = at(box, step.from), moves = Math.max(1, step.moves ?? 8)
    await touch.dispatch('touchStart', [{x, y, id: 1}])
    for (let i = 1; i <= moves; i++) await touch.dispatch('touchMove', [{x: x + step.by.dx * i / moves, y: y + step.by.dy * i / moves, id: 1}])
    await touch.dispatch('touchEnd', [])
  })),
  builtin('touch-pinch', (page, step, {box}) => touching(page, async touch => {
    if (!(step.scale > 0)) throw new RangeError(`touch-pinch: scale must be above 0 (got ${step.scale})`)
    const [cx, cy] = at(box, step.at), d0 = step.distance ?? 100, turn = (step.turn ?? 0) * Math.PI / 180, moves = Math.max(1, step.moves ?? 8)
    const [a, b] = pinchPoints(cx, cy, d0, 0)
    // One finger, then the second, as hands do: a gesture sees one pointer go down before the other.
    await touch.dispatch('touchStart', [a])
    await touch.dispatch('touchStart', [a, b])
    for (let i = 1; i <= moves; i++) {
      const t = i / moves
      await touch.dispatch('touchMove', pinchPoints(cx, cy, d0 * (1 + (step.scale - 1) * t), turn * t))
    }
    await touch.dispatch('touchEnd', [])
  })),
])

/** The kinds of step known in this process (the built-in ones and those registered). */
export function interactionStepKinds(): string[] {
  return [...RUNNERS.keys()]
}
/** Adds a kind of step (or replaces one): `{kind, ...options}` then runs `runner(page, step, context)`. */
export function registerInteractionStep(kind: string, runner: InteractionStepRunner): void {
  RUNNERS.set(kind, runner)
}

/** The step's name: its own, else its kind and what it acts on (`drag 120,40`, `select mollweide`). */
export function interactionStepName(step: InteractionStep): string {
  if (step.name) return step.name
  const s = step as BuiltinStep
  switch (s.kind) {
    case 'tap': return `tap ${(s.at ?? [0.5, 0.5]).join(',')}`
    case 'drag': return `drag ${s.by.dx},${s.by.dy}`
    case 'wheel': return `wheel ${s.deltaY}${(s.ticks ?? 1) > 1 ? `×${s.ticks}` : ''}`
    case 'select': return `select ${s.value}`
    case 'press': return `press ${s.key}`
    case 'click': return `click ${s.selector}`
    case 'wait': return `wait ${s.ms}`
    case 'touch-tap': return `touch-tap ${(s.at ?? [0.5, 0.5]).join(',')}`
    case 'touch-drag': return `touch-drag ${s.by.dx},${s.by.dy}`
    case 'touch-pinch': return `touch-pinch ×${s.scale}${s.turn ? ` ${s.turn}°` : ''}`
    case undefined: return 'step'
    default: return String(step.kind)
  }
}

/** Runs one step on the page. An unknown kind throws, naming the known ones. */
export async function runInteractionStep(page: InteractionPage, step: InteractionStep, context: InteractionContext): Promise<void> {
  if (typeof (step as {run?: unknown}).run === 'function' && !(step as {kind?: unknown}).kind) {
    await (step as {run: (page: InteractionPage, context: InteractionContext) => Promise<void> | void}).run(page, context)
    return
  }
  const runner = RUNNERS.get(String(step.kind))
  if (!runner) throw new TypeError(`Unknown interaction step ${String(step.kind)} (known: ${interactionStepKinds().join(', ')})`)
  await runner(page, step as RegisteredStep, context)
}

/** The steps of mapInteraction's defaults and of `--interact default`: a tap in the middle, a drag, a wheel turn. */
export const DEFAULT_INTERACTIONS: readonly InteractionStep[] = [
  {kind: 'tap', at: [0.5, 0.5]}, {kind: 'drag', by: {dx: 120, dy: 40}}, {kind: 'wheel', deltaY: -400},
]

// ---------------------------------------------------------------------------------------------------------------
// Timing, in the page

/** The kinds of input timed: each, from its `timeStamp` to the end of the frame that follows it. */
const INPUTS = ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'click', 'wheel', 'keydown', 'input', 'change', 'touchstart', 'touchmove', 'touchend']

interface TimingState {
  on: boolean
  latencies: number[]
  pending: number[]
  frames: number[]
  longTasks: number[]
  flushing: boolean
  frameLoop: number
  started: number
}
/** In the page: starts recording inputs, frames and long tasks. */
function startIn(kinds: readonly string[]): void {
  const w = window as Window & {__orbcraftTiming?: TimingState}
  const state = w.__orbcraftTiming ??= (() => {
    const s: TimingState = {started: 0, on: false, latencies: [], pending: [], frames: [], longTasks: [], flushing: false, frameLoop: 0}
    const channel = new MessageChannel()
    // After the frame: a message posted from requestAnimationFrame is handled once the frame has been painted.
    channel.port1.onmessage = () => {
      const now = performance.now()
      for (const stamp of s.pending) s.latencies.push(now - stamp)
      s.pending = []
      s.flushing = false
    }
    const input = (event: Event) => {
      if (!s.on) return
      s.pending.push(event.timeStamp)
      if (!s.flushing) { s.flushing = true; requestAnimationFrame(() => channel.port2.postMessage(0)) }
    }
    for (const kind of kinds) window.addEventListener(kind, input, {capture: true, passive: true})
    try {
      new PerformanceObserver(list => { if (s.on) for (const entry of list.getEntries()) s.longTasks.push(entry.duration) }).observe({type: 'longtask'})
    } catch {}
    return s
  })()
  state.on = true
  state.latencies = []; state.pending = []; state.frames = []; state.longTasks = []
  const loop = (time: number) => { if (!state.on) return; state.frames.push(time); state.frameLoop = requestAnimationFrame(loop) }
  state.frameLoop = requestAnimationFrame(loop)
  state.started = performance.now()
}
/** In the page: waits for the inputs' frames, stops and returns what was recorded. */
function stopIn(): Promise<{latencies: number[]; gaps: number[]; frames: number; longTasks: number[]; ms: number}> {
  const state = (window as Window & {__orbcraftTiming?: TimingState}).__orbcraftTiming!
  return new Promise(done => {
    const finish = () => {
      if (state.pending.length) { requestAnimationFrame(() => setTimeout(finish, 0)); return }
      state.on = false
      cancelAnimationFrame(state.frameLoop)
      const gaps: number[] = []
      for (let i = 1; i < state.frames.length; i++) gaps.push(state.frames[i] - state.frames[i - 1])
      done({latencies: state.latencies, gaps, frames: state.frames.length, longTasks: state.longTasks, ms: performance.now() - state.started})
    }
    requestAnimationFrame(() => setTimeout(finish, 0))
  })
}

export async function startInteractionTiming(page: InteractionPage): Promise<void> {
  await page.evaluate(startIn, INPUTS)
}

/** Order statistics of a list of milliseconds, rounded to 0.1 ms; null without values. */
export interface Spread {p50: number; p95: number; max: number}
/** The value below which `q` of the values lie (nearest rank); null without values. */
export function quantile(values: readonly number[], q: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
}
export function spread(values: readonly number[]): Spread | null {
  if (!values.length) return null
  const round = (value: number) => Math.round(value * 10) / 10
  return {p50: round(quantile(values, 0.5)!), p95: round(quantile(values, 0.95)!), max: round(Math.max(...values))}
}

export interface InteractionTiming {
  name: string
  /** Inputs the page received (a drag is many pointer moves). */
  inputs: number
  /** From each input's time stamp to the end of the frame after it (handlers, rendering and paint), milliseconds. */
  latency: Spread | null
  /** Time between frames while the step and its settling ran: a long gap is a frame the page dropped. */
  frameGap: Spread | null
  frames: number
  /** What the long tasks during the step ran beyond 50 ms, summed (blocking time). */
  blockingMs: number
  /** The step and its settling, milliseconds of the page's clock. */
  ms: number
  /** Set when the step threw; the others are then what was recorded until then. */
  error?: string
}

/** Stops recording and summarises it under the step's name. */
export async function stopInteractionTiming(page: InteractionPage, name: string): Promise<InteractionTiming> {
  const seen = await page.evaluate(stopIn, undefined)
  return {name, inputs: seen.latencies.length, latency: spread(seen.latencies), frameGap: spread(seen.gaps), frames: seen.frames,
    blockingMs: Math.round(seen.longTasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0)), ms: Math.round(seen.ms)}
}

/** Runs a step while timing it, then waits `settleMs` (default 300: inertia, animated zoom) before stopping. */
export async function timeInteraction(page: InteractionPage, step: InteractionStep, context: InteractionContext & {settleMs?: number}): Promise<InteractionTiming> {
  await startInteractionTiming(page)
  let error: string | undefined
  try { await runInteractionStep(page, step, context) } catch (thrown) { error = String((thrown as Error)?.message ?? thrown).split('\n')[0] }
  await page.waitForTimeout(context.settleMs ?? 300)
  const timing = await stopInteractionTiming(page, interactionStepName(step))
  return error === undefined ? timing : {...timing, error}
}

export interface MeasureInteractionsOptions {
  /** The map (a canvas, an SVG or an element holding one): the box the steps' points are fractions of. Default `canvas`. */
  map?: string
  /** Default `DEFAULT_INTERACTIONS`. */
  steps?: readonly InteractionStep[]
  /** After each step, milliseconds. Default 300. */
  settleMs?: number
}
/** Times each step in turn on a loaded page. A map that is not there is one timing with an error. */
export async function measureInteractions(page: InteractionPage, options: MeasureInteractionsOptions = {}): Promise<InteractionTiming[]> {
  const map = options.map ?? 'canvas'
  const box = await page.locator(map).first().boundingBox({timeout: 5000}).catch(() => null)
  if (!box || !box.width || !box.height) return [{name: 'map', inputs: 0, latency: null, frameGap: null, frames: 0, blockingMs: 0, ms: 0, error: `no visible ${map}`}]
  const out: InteractionTiming[] = []
  for (const step of options.steps ?? DEFAULT_INTERACTIONS) out.push(await timeInteraction(page, step, {box, settleMs: options.settleMs}))
  return out
}
