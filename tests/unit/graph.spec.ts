import assert from 'node:assert/strict'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {test} from 'bun:test'

/**
 * The first message of a worker running `source`. A worker thread that never starts (seen once
 * on a loaded CI runner: no message and no error for 30 s) is stopped and started again; a
 * worker that fails or stays silent every time fails the test.
 */
async function firstMessage(source: string | number | boolean, attempts = 3, patienceMs = 8000) {
  for (let attempt = 1; ; attempt++) {
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(source)))
    const silent = new AbortController()
    const timer = setTimeout(() => silent.abort(), patienceMs)
    try {
      const [result] = await once(worker, 'message', {signal: silent.signal})
      return result
    } catch (error) {
      if (!silent.signal.aborted || attempt === attempts) throw error
    } finally {
      clearTimeout(timer)
      await worker.terminate()
    }
  }
}

test('a worker shares graph compilation and keeps independent scenes', async () => {
  const entry = import.meta.resolve('@dajiaohuang/orbcraft/graph/kernel')
  const result = await firstMessage(`
    import {parentPort} from 'node:worker_threads'
    import {createGraphKernel} from ${JSON.stringify(entry)}
    let loads = 0
    const fetchModule = globalThis.fetch
    globalThis.fetch = (...args) => { loads++; return fetchModule(...args) }
    const labels = []
    const renderer = {node(){},edge(){},label(x,y,text){labels.push(text)}}
    const [left,right]=await Promise.all([createGraphKernel(renderer),createGraphKernel(renderer)])
    for(const [view,id,text] of [[left,1,'木星'],[right,2,'Europa'],[left,3,'Io']]){
      view.setScene({nodes:[{id,label:text}]})
      view.focus(id,200,100)
      view.draw(200,100)
    }
    parentPort.postMessage({loads,labels,selected:[left.pick(100,50),right.pick(100,50)]})
  `)
  assert.deepEqual(result,{loads:1,labels:['木星','Europa','Io'],selected:[3,2]})
}, 30000)
