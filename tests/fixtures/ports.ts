import type {FromWorker, ToWorker} from '../../src/raster/protocol'

type Messages<T> = Set<(event: MessageEvent<T>) => void>

// Only the array buffers move. Bitmap doubles have a close method and cannot be cloned.
function endpoint<In, Out>(mine: Messages<In>, theirs: Messages<Out>) {
  const posted: {message: Out; transfer: Transferable[]}[] = []
  return {
    posted,
    postMessage(message: Out, transfer: Transferable[] = []) {
      posted.push({message, transfer})
      const buffers = transfer.filter(item => item instanceof ArrayBuffer)
      const data = buffers.length ? structuredClone(message, {transfer: buffers}) : message
      setTimeout(() => {
        for (const listener of theirs) listener(new MessageEvent('message', {data}))
      }, 0)
    },
    addEventListener: (_type: 'message', listener: (event: MessageEvent<In>) => void) => mine.add(listener),
    removeEventListener: (_type: 'message', listener: (event: MessageEvent<In>) => void) => mine.delete(listener),
  }
}

export function pair() {
  const page: Messages<FromWorker> = new Set(), worker: Messages<ToWorker> = new Set()
  return [endpoint(page, worker), endpoint(worker, page)] as const
}
