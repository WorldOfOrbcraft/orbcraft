import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {test, expect} from '@playwright/test'

// PersistentByteStore against a real IndexedDB: budget eviction, namespaces,
// obsolescence, write-behind and validation through `load`.
test('PersistentByteStore persists, evicts and invalidates in IndexedDB', async ({page}) => {
  await page.route('http://orbcraft.test/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>t</title>'})
    return route.fulfill({contentType: 'text/javascript', body: await readFile(join('dist', path.slice(1)))})
  })
  await page.goto('http://orbcraft.test/')
  const result = await page.evaluate(async () => {
    const {PersistentByteStore} = await import('/data-persistent.js')
    const bytes = (n, fill = 1) => new Uint8Array(n).fill(fill).buffer
    const store = new PersistentByteStore({
      database: 'orbcraft-test', maxBytes: 100,
      namespaceOf: key => key.split('/')[0],
      isObsolete: (stored, active) => stored.startsWith('r') && active.startsWith('r') && stored !== active,
    })
    const out = {}
    out.firstWrite = await store.write('r1/a', bytes(40))
    out.read = (await store.read('r1/a'))?.byteLength
    await store.write('r1/b', bytes(40))
    await new Promise(resolve => setTimeout(resolve, 5))
    await store.read('r1/a')
    // 40 + 40 + 40 > 100: the least recently read record (b) leaves.
    await store.write('r1/c', bytes(40))
    out.afterEviction = [await store.read('r1/a'), await store.read('r1/b'), await store.read('r1/c')].map(value => value?.byteLength ?? null)
    out.tooLarge = await store.write('r1/huge', bytes(101))
    await store.write('shared/x', bytes(10))
    // A new release makes r1 obsolete but keeps other namespaces.
    await store.write('r2/a', bytes(10))
    out.afterUpgrade = [await store.read('r1/a'), await store.read('shared/x'), await store.read('r2/a')].map(value => value?.byteLength ?? null)

    let loads = 0
    const load = async () => { loads++; return bytes(8, 7) }
    const validate = buffer => { if (new Uint8Array(buffer)[0] !== 7) throw new Error('invalid') }
    out.loadFirst = (await store.load('r2/v', load, {validate})).cached
    await store.flush()
    out.loadSecond = (await store.load('r2/v', load, {validate})).cached
    await store.write('r2/v', bytes(8, 1))
    out.loadCorrupt = (await store.load('r2/v', load, {validate})).cached
    out.loads = loads
    out.scheduledTwice = [store.schedule('r2/q', bytes(4)), store.schedule('r2/q', bytes(4))]
    await store.flush()
    out.scheduled = (await store.read('r2/q'))?.byteLength
    await store.delete('r2/q')
    out.deleted = await store.read('r2/q')
    await store.clear()
    out.cleared = await store.read('r2/a')
    out.diagnostics = store.diagnostics
    return out
  })
  expect(result.firstWrite).toBe(true)
  expect(result.read).toBe(40)
  expect(result.afterEviction).toEqual([40, null, 40])
  expect(result.tooLarge).toBe(false)
  expect(result.afterUpgrade).toEqual([null, 10, 10])
  expect([result.loadFirst, result.loadSecond, result.loadCorrupt, result.loads]).toEqual([false, true, false, 2])
  expect(result.scheduledTwice).toEqual([true, true])
  expect(result.scheduled).toBe(4)
  expect(result.deleted).toBeNull()
  expect(result.cleared).toBeNull()
  expect(result.diagnostics.pendingWrites).toBe(0)
})
