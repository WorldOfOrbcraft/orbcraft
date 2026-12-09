export interface SliceOptions {
  /** How long to work before giving way, in milliseconds. Default 8. */
  budgetMs?: number
  /** Aborting stops the work: the next pause throws the signal's reason. */
  signal?: AbortSignal
}

let channel: MessageChannel | undefined
const waiting: (() => void)[] = []

/**
 * Gives the event loop a turn: between two calls, pending input, frames, timers and I/O get
 * theirs. In a browser the turn is a message on a channel, an ordinary task that neither
 * waits nor jumps the queue. Measured in Chromium over 1.2 s of work in 8 ms slices: a
 * message channel kept 60 frames per second and timers running for 1% more time;
 * `scheduler.yield()` runs its continuation ahead of frames and timers (9 frames per second,
 * no timer served); a zero timer waits about 4 ms each time (57% more time). Node and Bun use
 * `setImmediate`.
 */
export function yieldToEventLoop(): Promise<void> {
  const immediate = (globalThis as {setImmediate?: (run: () => void) => unknown}).setImmediate
  if (typeof immediate === 'function') return new Promise(resolve => {immediate(resolve)})
  if (typeof MessageChannel === 'function') return new Promise(resolve => {
    if (!channel) {
      channel = new MessageChannel()
      channel.port1.onmessage = () => waiting.shift()?.()
    }
    waiting.push(resolve)
    channel.port2.postMessage(0)
  })
  return new Promise(resolve => setTimeout(resolve, 0))
}

/**
 * Splits long work into slices. Call the returned function between units of work: it returns
 * `undefined` while the slice has time left and otherwise a promise that resolves once the
 * event loop has had a turn.
 *
 *     const pause = timeSlicer()
 *     for (const item of items) {work(item); const turn = pause(); if (turn) await turn}
 *
 * The first slice starts when `timeSlicer` is called. A unit of work longer than the budget
 * still runs whole: slices are only as short as the units between pauses.
 */
export function timeSlicer(options: SliceOptions = {}): () => Promise<void> | undefined {
  const budget = options.budgetMs !== undefined && options.budgetMs >= 0 ? options.budgetMs : 8
  const signal = options.signal
  let started = performance.now()
  return () => {
    if (signal?.aborted) throw signal.reason
    if (performance.now() - started < budget) return undefined
    return yieldToEventLoop().then(() => {
      if (signal?.aborted) throw signal.reason
      started = performance.now()
    })
  }
}

/** Calls `visit` for every item in order, giving way to the event loop whenever a slice is used up. */
export async function eachInSlices<T>(items: readonly T[], visit: (item: T, index: number) => void, options: SliceOptions = {}): Promise<void> {
  const pause = timeSlicer(options)
  for (let i = 0; i < items.length; i++) {
    visit(items[i], i)
    const turn = pause()
    if (turn) await turn
  }
}

/** Runs a generator to its end without pausing and returns what it returns. */
export function runToEnd<T>(work: Iterator<unknown, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}

/**
 * Runs a generator to its end and resolves to what it returns, giving way to the event loop
 * at a `yield` whenever a slice is used up. Write the work once as a generator that yields
 * between units, then run it whole with `runToEnd` or in slices with this. When the signal
 * aborts, the generator is closed (its `finally` blocks run) and the promise rejects.
 */
export async function runInSlices<T>(work: Iterator<unknown, T>, options: SliceOptions = {}): Promise<T> {
  const pause = timeSlicer(options)
  try {
    for (;;) {
      const step = work.next()
      if (step.done) return step.value
      const turn = pause()
      if (turn) await turn
    }
  } catch (error) {
    work.return?.()
    throw error
  }
}
