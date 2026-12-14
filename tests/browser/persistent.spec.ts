import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {test, expect} from '@playwright/test'

test.beforeEach(async ({page}) => {
  await page.route('http://orbcraft.test/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>t</title>'})
    return route.fulfill({contentType: 'text/javascript', body: await readFile(join('dist', path.slice(1)))})
  })
  await page.goto('http://orbcraft.test/')
})

// PersistentByteStore against a real IndexedDB: budget eviction, namespaces,
// obsolescence, write-behind and validation through `load`.
test('PersistentByteStore persists, evicts and invalidates in IndexedDB', async ({page}) => {
  const result = await page.evaluate(async () => {
    const {PersistentByteStore} = await import('/data-persistent.js')
    const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill).buffer
    const store = new PersistentByteStore({
      database: 'orbcraft-test', maxBytes: 100,
      namespaceOf: key => key.split('/')[0],
      isObsolete: (stored, active) => stored.startsWith('r') && active.startsWith('r') && stored !== active,
    })
    const firstWrite = await store.write('r1/a', bytes(40))
    const read = (await store.read('r1/a'))?.byteLength
    await store.write('r1/b', bytes(40))
    await new Promise(resolve => setTimeout(resolve, 5))
    await store.read('r1/a')
    // 40 + 40 + 40 > 100: the least recently read record (b) leaves.
    await store.write('r1/c', bytes(40))
    const afterEviction = [await store.read('r1/a'), await store.read('r1/b'), await store.read('r1/c')].map(value => value?.byteLength ?? null)
    const tooLarge = await store.write('r1/huge', bytes(101))
    await store.write('shared/x', bytes(10))
    // A new release makes r1 obsolete but keeps other namespaces.
    await store.write('r2/a', bytes(10))
    const afterUpgrade = [await store.read('r1/a'), await store.read('shared/x'), await store.read('r2/a')].map(value => value?.byteLength ?? null)

    let loads = 0
    const load = async () => { loads++; return bytes(8, 7) }
    const validate = (buffer: ArrayBuffer) => { if (new Uint8Array(buffer)[0] !== 7) throw new Error('invalid') }
    const loadFirst = (await store.load('r2/v', load, {validate})).cached
    await store.flush()
    const loadSecond = (await store.load('r2/v', load, {validate})).cached
    await store.write('r2/v', bytes(8, 1))
    const loadCorrupt = (await store.load('r2/v', load, {validate})).cached
    const scheduledTwice = [store.schedule('r2/q', bytes(4)), store.schedule('r2/q', bytes(4))]
    await store.flush()
    const scheduled = (await store.read('r2/q'))?.byteLength
    await store.delete('r2/q')
    const deleted = await store.read('r2/q')
    await store.clear()
    const cleared = await store.read('r2/a')
    const diagnostics = store.diagnostics
    return {firstWrite, read, afterEviction, tooLarge, afterUpgrade, loadFirst, loadSecond, loadCorrupt,
      loads, scheduledTwice, scheduled, deleted, cleared, diagnostics}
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

test('PersistentByteStore invalidates scheduled writes and recovers their budget', async ({page}) => {
  const result = await page.evaluate(async () => {
    const {PersistentByteStore} = await import('/data-persistent.js')
    const store = new PersistentByteStore({database: 'orbcraft-invalidation', maxPendingBytes: 24})
    const active = store.schedule('active', new ArrayBuffer(8))
    const queued = store.schedule('queued', new ArrayBuffer(16))
    await store.delete('queued')
    await store.flush()
    const retainedAfterDelete = store.diagnostics.retainedBytes
    const queuedAfterDelete = (await store.read('queued'))?.byteLength ?? null
    const fitsAfterDelete = store.schedule('next', new ArrayBuffer(16))
    await store.flush()

    const deletingActive = store.schedule('delete-me', new ArrayBuffer(8))
    await store.delete('delete-me')
    await store.flush()
    const activeAfterDelete = (await store.read('delete-me'))?.byteLength ?? null
    store.schedule('clear-me', new ArrayBuffer(8))
    await store.clear()
    await store.flush()
    const activeAfterClear = (await store.read('clear-me'))?.byteLength ?? null

    store.schedule('replace', new Uint8Array([1]).buffer)
    const deleting = store.delete('replace')
    const replacementAccepted = store.schedule('replace', new Uint8Array([2]).buffer)
    await deleting
    await store.flush()
    const replacement = new Uint8Array(await store.read('replace') ?? new ArrayBuffer(0))[0]
    return {active, queued, retainedAfterDelete, queuedAfterDelete, fitsAfterDelete, deletingActive, activeAfterDelete,
      activeAfterClear, replacementAccepted, replacement}
  })

  expect(result).toEqual({
    active: true, queued: true, retainedAfterDelete: 0, queuedAfterDelete: null, fitsAfterDelete: true,
    deletingActive: true, activeAfterDelete: null, activeAfterClear: null, replacementAccepted: true, replacement: 2,
  })
})
