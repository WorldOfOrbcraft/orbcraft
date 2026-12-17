import {expect, test} from 'bun:test'
import {LatestRequestGate, WorkerPool, WorkerRpc, serveWorkerRpc, type RpcEndpoint} from '../../src/render/workerRpc'

// 0.28.0 worker lifecycle (docs/worker-0280-lifecycle.md): a detached port keeps no handler of the rpc that let it go,
// and a worker that cannot start fails its own call and gives its pool slot back.

/** The outcome of a promise within `ms`: 'pending', 'resolved' or 'rejected: <message>'. */
const outcome = (promise: Promise<unknown>, ms = 30): Promise<string> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = new Promise<string>(done => { timer = setTimeout(() => done('pending'), ms) })
  return Promise.race([
    promise.then(() => 'resolved', (error: unknown) => `rejected: ${(error as Error).message}`),
    pending,
  ]).finally(() => clearTimeout(timer))
}

/** The value of a promise, or a failure if it stays pending for `ms`. */
const within = <T>(promise: Promise<T>, ms = 1000): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('still pending')), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/** A port double: records what the rpc posts, and lets the test fire the handlers a worker would. */
class FakePort {
  onmessage: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessageerror: ((event: unknown) => void) | null = null
  readonly posted: unknown[] = []
  postMessage(message: unknown): void { this.posted.push(message) }
}

/** A real worker stand-in: a MessageChannel whose far end runs serveWorkerRpc; `terminate` ends both ends. */
function serve(): RpcEndpoint {
  const channel = new MessageChannel()
  const dispose = serveWorkerRpc(async (request: {n: number; wait?: number}) => {
    if (request.wait) await new Promise(done => setTimeout(done, request.wait))
    return request.n * 2
  }, {scope: channel.port2})
  const port = channel.port1 as unknown as RpcEndpoint
  port.terminate = () => { dispose(); channel.port1.close(); channel.port2.close() }
  return port
}

test('WorkerRpc: after fail, a late error or messageerror from the detached port does not fail the next worker', async () => {
  const old = new FakePort(), fresh = new FakePort()
  let port: FakePort = old
  // terminate: false, so the old port stays open after fail (a port the caller owns).
  const rpc = new WorkerRpc<{n: number}, number>({create: () => port as unknown as RpcEndpoint, terminate: false})
  const lost = outcome(rpc.call({n: 1}))
  rpc.fail(new Error('reset'))
  expect(await lost).toBe('rejected: reset')

  port = fresh
  const current = rpc.call({n: 2})
  expect(fresh.posted).toEqual([{id: 2, n: 2}])
  // The old port reports a crash after the detach: it belongs to no call of the rpc any more.
  old.onerror?.({type: 'error', message: 'late crash'})
  old.onmessageerror?.({type: 'messageerror'})
  expect(await outcome(current)).toBe('pending')
  fresh.onmessage?.({type: 'message', data: {id: 2, data: 4}})
  expect(await current).toBe(4)
})

test('WorkerRpc: detach clears only the handlers it assigned, not a handler someone else set on the port', async () => {
  const port = new FakePort()
  const rpc = new WorkerRpc<{n: number}, number>({create: () => port as unknown as RpcEndpoint, terminate: false})
  const pending = rpc.call({n: 1})
  const own = () => {}
  port.onerror = own
  rpc.fail(new Error('reset'))
  await expect(pending).rejects.toThrow('reset')
  expect(port.onerror).toBe(own)
  expect(port.onmessage).toBeNull()
  expect(port.onmessageerror).toBeNull()
})

test('WorkerRpc: a worker that cannot be created rejects the call instead of throwing', async () => {
  const rpc = new WorkerRpc<{n: number}, number>({create: () => { throw new Error('worker blocked') }})
  let thrown: unknown = null
  let promise: Promise<number> | undefined
  try { promise = rpc.call({n: 1}) } catch (error) { thrown = error }
  expect(thrown).toBeNull()
  expect(await outcome(promise!)).toBe('rejected: worker blocked')
  expect(rpc.size).toBe(0)
})

test('WorkerPool: a worker that cannot start fails its call and gives the slot back', async () => {
  let attempts = 0
  const pool = new WorkerPool<{n: number}, number>({
    size: 1, idleMs: Infinity,
    create: () => { if (attempts++ === 0) throw new Error('no first worker'); return serve() },
  })
  await expect(within(pool.call({n: 1}))).rejects.toThrow('no first worker')
  // The slot is not lost: the next call starts a worker and answers.
  expect(await within(pool.call({n: 2}))).toBe(4)
  pool.dispose()
})

test('WorkerPool: when a queued call finds no fresh worker, it rejects and the queue goes on', async () => {
  let attempts = 0
  const pool = new WorkerPool<{n: number; wait?: number}, number>({
    size: 1, idleMs: Infinity,
    create: () => { if (++attempts === 2) throw new Error('no second worker'); return serve() },
  })
  const controller = new AbortController()
  // terminateOnAbort ends the running call's worker; the queued call then needs a second worker, which fails to start.
  const running = outcome(pool.call({n: 1, wait: 50}, {signal: controller.signal, terminateOnAbort: true}), 1000)
  // Watched from now on: the queued call settles in the same turn as the running one, before the test reads it.
  const queued = outcome(pool.call({n: 2}), 1000)
  controller.abort(new Error('stop'))
  expect(await running).toBe('rejected: stop')
  expect(await queued).toBe('rejected: no second worker')
  expect(await within(pool.call({n: 3}))).toBe(6)
  pool.dispose()
})

test('throwing message and error hooks settle calls and leave no pending entries', async () => {
  for (const stage of ['decode', 'replyError', 'unpack', 'workerError', 'progress'] as const) {
    const port = new FakePort()
    const fail = (): never => { throw new Error(stage) }
    const rpc = new WorkerRpc({
      create: () => port as unknown as RpcEndpoint,
      decode: stage === 'decode' ? fail : undefined,
      replyError: fail, workerError: fail, coordinates: {pack: fail, unpack: fail},
    })
    const done = outcome(rpc.call({}, {onProgress: fail}))
    if (stage === 'workerError') port.onerror?.({type: 'error'})
    else port.onmessage?.({type: 'message', data: stage === 'progress' ? {id: 1, progress: 0}
      : stage === 'replyError' ? {id: 1, error: 'bad'} : {id: 1, data: {}}})
    expect(await done).toBe('rejected: ' + stage)
    expect(rpc.size).toBe(0)
    rpc.fail('done')
  }
})

test('throwing teardown hooks cannot strand running calls or the pool queue', async () => {
  const failed: unknown[] = []
  const pool = new WorkerPool({
    size: 2, create: () => ({postMessage() {}, terminate() { throw new Error('teardown') }}),
    terminated: reason => failed.push(reason),
  })
  const pending = [1, 2, 3].map(i => outcome(pool.call({i})))
  const reason = new Error('closing all')
  expect(() => pool.dispose(reason)).toThrow(AggregateError)
  expect(failed).toEqual([reason, reason])
  expect(await Promise.all(pending)).toEqual(Array(3).fill('rejected: closing all'))
  expect(await outcome(pool.call({}))).toBe('rejected: closing all')
  expect(() => new WorkerPool({size: 0, create: serve})).toThrow(RangeError)
  expect(() => new WorkerPool({size: NaN, create: serve})).toThrow(RangeError)
})

test('very long deadlines never wrap around to an immediate timeout', async () => {
  let started = 0
  const pool = new WorkerPool<{n: number; wait?: number}, number>({size: 1, idleMs: 2 ** 31, create() { started++; return serve() }})
  try {
    for (const timeoutMs of [Infinity, 2 ** 31]) {
      expect(await within(pool.call({n: 4, wait: 10}, {timeoutMs}))).toBe(8)
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(started).toBe(1)
  } finally { pool.dispose() }
})

test('only the immediate predecessor can be deferred, including reentrant cancellation', () => {
  const gate = new LatestRequestGate()
  const first = gate.begin(), second = gate.begin({deferAbort: true})
  expect(first.controller.signal.aborted).toBe(false)
  const third = gate.begin({deferAbort: true})
  expect(first.controller.signal.aborted).toBe(true)
  second.abortPrevious()
  expect(second.controller.signal.aborted).toBe(false)
  expect(gate.isCurrent(third)).toBe(true)
  third.abortPrevious()
  expect(second.controller.signal.aborted).toBe(true)
  const fourth = gate.begin({deferAbort: true})
  third.controller.signal.addEventListener('abort', () => { gate.begin() })
  gate.cancel()
  expect(third.controller.signal.aborted).toBe(true)
  expect(fourth.controller.signal.aborted).toBe(true)
})

test('a failed progress consumer cancels or terminates the underlying work', async () => {
  for (const terminateOnAbort of [false, true]) {
    const port = new FakePort(), stopped: unknown[] = []
    const rpc = new WorkerRpc({create: () => port as unknown as RpcEndpoint, terminated: e => stopped.push(e)})
    const failure = new Error('lost preview')
    const pending = rpc.call({}, {terminateOnAbort, onProgress() { throw failure }})
    port.onmessage?.({type: 'message', data: {id: 1, progress: 0}})
    await expect(within(pending)).rejects.toBe(failure)
    expect(stopped).toEqual(terminateOnAbort ? [failure] : [])
    expect(port.posted).toEqual(terminateOnAbort ? [{id: 1}] : [{id: 1}, {id: 1, cancel: true}])
    expect(rpc.size).toBe(0)
  }
})

test('default requests reject reserved fields before posting, including a conflicting id', async () => {
  const port = new FakePort()
  const rpc = new WorkerRpc({create: () => port as unknown as RpcEndpoint})
  await expect(rpc.call({id: 2})).rejects.toThrow(/reserves/)
  await expect(rpc.call({cancel: true})).rejects.toThrow(/reserves/)
  expect(rpc.size).toBe(0)
  const call = rpc.call({payload: {id: 3, cancel: true}})
  expect(port.posted).toEqual([{id: 3, payload: {id: 3, cancel: true}}])
  port.onmessage?.({type: 'message', data: {id: 3, data: 'sent'}})
  expect(await call).toBe('sent')
})

test('failures formatting or sending an error cannot wedge the worker queue', async () => {
  for (const serial of [true, false]) {
    const {port1, port2} = new MessageChannel()
    const stop = serveWorkerRpc((request: {n: number}) => {
      if (!request.n) throw undefined
      if (request.n < 0) throw new Error('negative')
      return request.n
    }, {
      scope: port2, serial,
      errorMessage: error => (error as Error).message,
      encodeReply(reply) {
        if (reply.error === 'negative') throw new Error('broken codec')
        return reply
      },
    })
    const rpc = new WorkerRpc<{n: number}, number>({create: () => port1})
    try {
      const results = [0, -1, 2].map(n => outcome(rpc.call({n}), 1000))
      expect(await Promise.all(results)).toEqual(['rejected: Worker request failed', 'rejected: negative', 'resolved'])
      expect(await within(rpc.call({n: 4}))).toBe(4)
    } finally {
      stop()
      rpc.fail(new Error('end'))
      port2.close()
    }
  }
})
