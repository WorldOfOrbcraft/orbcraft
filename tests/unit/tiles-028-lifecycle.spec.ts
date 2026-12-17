import {expect, spyOn, test} from 'bun:test'
import {TilesRenderer} from '3d-tiles-renderer/three'
import {Group, PerspectiveCamera, type Vector2, type WebGLRenderer} from 'three'
import {tiles3DModule as lazyTiles, type TilesContext as LazyTilesContext} from '../../src/integrations'
import {tiles3DModule as synchronousTiles, type TilesContext} from '../../src/integrations/tiles'

// Always a local data URL. Lifecycle tests exercise the renderer without fetching tile content.
const url = 'data:application/json,%7B%7D'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {resolve = done})
  return {promise, resolve}
}

function host(invalidate: () => void = () => {}) {
  const scene = new Group(), sibling = new Group()
  scene.add(sibling)
  const existingUpdate = () => {}
  const beforeRender = new Set([existingUpdate])
  const camera = new PerspectiveCamera(45, 4 / 3, 0.1, 1000)
  // The integration only needs the host renderer's dimensions. No DOM or GL context is required.
  const renderer = {getSize: (out: Vector2) => out.set(640, 480)} as WebGLRenderer
  const context: TilesContext = {scene, beforeRender, camera, renderer, invalidate}
  return {context, scene, sibling, beforeRender, existingUpdate, camera}
}

function attachedRenderer(scene: Group): TilesRenderer {
  const group = scene.children[1] as Group & {tilesRenderer?: TilesRenderer}
  expect(group?.isGroup).toBe(true)
  expect(group?.tilesRenderer).toBeInstanceOf(TilesRenderer)
  return group.tilesRenderer!
}

test('the direct entry attaches synchronously and disposes its renderer on detach', () => {
  let invalidated = 0, disposed = 0
  const failures: unknown[] = []
  const {context, scene, sibling, beforeRender, existingUpdate, camera} = host(() => {invalidated++})
  const module = synchronousTiles(url, {errorTarget: 6, maxBytes: 123456, onError: error => failures.push(error)})
  expect(module.id).toBe(`3d-tiles:${url}`)
  const detach = module.attach(context)
  try {
    const tiles = attachedRenderer(scene)
    expect(tiles.hasCamera(camera)).toBe(true)
    expect(tiles.errorTarget).toBe(6)
    expect(tiles.lruCache.maxBytesSize).toBe(123456)
    expect(beforeRender.size).toBe(2)
    tiles.registerPlugin({name: 'lifecycle-test', dispose: () => {disposed++}})
    tiles.dispatchEvent({type: 'needs-update'})
    expect(invalidated).toBe(2)
    const error = new Error('tile cannot be parsed')
    tiles.dispatchEvent({type: 'load-error', error, tile: null, url})
    expect(failures).toEqual([error])
    detach?.()
    detach?.()
    expect(disposed).toBe(1)
    tiles.dispatchEvent({type: 'needs-update'})
    tiles.dispatchEvent({type: 'load-error', error, tile: null, url})
    expect(invalidated).toBe(2)
    expect(failures).toHaveLength(1)
    expect(scene.children).toEqual([sibling])
    expect([...beforeRender]).toEqual([existingUpdate])
  } finally {
    detach?.()
  }
})

test('the aggregate entry can detach while the renderer import is pending', async () => {
  let invalidated = 0
  const errors: unknown[] = []
  const {context, scene, sibling, beforeRender, existingUpdate} = host(() => {invalidated++})
  const loaded = deferred<void>()
  const control = host(() => loaded.resolve(undefined))
  const cancelled = lazyTiles(url, {onError: error => errors.push(error)}).attach(context)
  const active = lazyTiles(url).attach(control.context)
  expect(scene.children).toEqual([sibling])
  expect(control.scene.children).toEqual([control.sibling])
  cancelled?.()
  try {
    // A sibling attach reaches the same import, so cancellation is verified after module resolution.
    await loaded.promise
    expect(scene.children).toEqual([sibling])
    expect([...beforeRender]).toEqual([existingUpdate])
    expect(invalidated).toBe(0)
    expect(errors).toEqual([])
  } finally {
    active?.()
    cancelled?.()
  }
})

test('the aggregate entry attaches later and detaches the live layer once', async () => {
  const loaded = deferred<void>()
  let disposed = 0
  const {context, scene, sibling, beforeRender, existingUpdate} = host(() => loaded.resolve(undefined))
  const structuralHost: LazyTilesContext = context
  const detach = lazyTiles(url, {errorTarget: 4, maxBytes: 12000}).attach(structuralHost)
  expect(scene.children).toEqual([sibling])
  try {
    await loaded.promise
    const tiles = attachedRenderer(scene)
    expect(tiles.errorTarget).toBe(4)
    expect(tiles.lruCache.maxBytesSize).toBe(12000)
    expect(beforeRender.size).toBe(2)
    tiles.registerPlugin({name: 'lifecycle-test', dispose: () => {disposed++}})
    detach?.()
    detach?.()
    expect(disposed).toBe(1)
    expect(scene.children).toEqual([sibling])
    expect([...beforeRender]).toEqual([existingUpdate])
  } finally {
    detach?.()
  }
})

test('simultaneous tile layers have independent budgets, data and scene ownership', async () => {
  const upstream = new TilesRenderer()
  const shared = upstream.lruCache, oldBudget = shared.maxBytesSize
  const a = host(), b = host(), ready = deferred<void>()
  b.context.invalidate = () => ready.resolve(undefined)
  const detachA = synchronousTiles(url, {maxBytes: 20_000}).attach(a.context)
  const detachB = lazyTiles(url, {maxBytes: 50_000}).attach(b.context)
  try {
    await ready.promise
    const first = attachedRenderer(a.scene).lruCache, second = attachedRenderer(b.scene).lruCache
    expect(first).not.toBe(second)
    expect(first).not.toBe(shared)
    expect(second).not.toBe(shared)
    expect(first.maxBytesSize).toBe(20_000)
    expect(second.maxBytesSize).toBe(50_000)
    expect(first.minBytesSize).toBeLessThan(first.maxBytesSize)
    expect(second.minBytesSize).toBeLessThan(second.maxBytesSize)
    expect(first.unloadPriorityCallback).toBe(shared.unloadPriorityCallback)
    expect(second.unloadPriorityCallback).toBe(shared.unloadPriorityCallback)
    expect(shared.maxBytesSize).toBe(oldBudget)
    const key = {}
    expect(first.add(key, () => {})).toBe(true)
    expect(second.has(key)).toBe(false)
    expect(shared.has(key)).toBe(false)
    first.remove(key)
    detachA?.()
    expect(a.scene.children).toEqual([a.sibling])
    expect(b.scene.children).toHaveLength(2)
    expect(second.maxBytesSize).toBe(50_000)
  } finally {
    detachA?.()
    detachB?.()
    upstream.dispose()
    shared.maxBytesSize = oldBudget
  }
})

test('a pending root load cannot redraw the host after the layer is detached', async () => {
  const root = deferred<{asset: {version: string}; root: object}>()
  const settled = deferred<void>()
  let invalidated = 0, requested = 0
  const {context, scene, sibling, beforeRender, existingUpdate} = host(() => {invalidated++})
  const detach = synchronousTiles(url).attach(context)
  try {
    const tiles = attachedRenderer(scene)
    tiles.registerPlugin({name: 'held-root', loadRootTileset: () => {requested++; return root.promise}})
    tiles.addEventListener('load-root-tileset', () => settled.resolve(undefined))
    for (const render of beforeRender) render()
    expect(requested).toBe(1)
    detach?.()
    const afterDetach = invalidated
    root.resolve({asset: {version: '1.0'}, root: {}})
    await settled.promise
    expect(invalidated).toBe(afterDetach)
    expect(scene.children).toEqual([sibling])
    expect([...beforeRender]).toEqual([existingUpdate])
  } finally {
    detach?.()
  }
})

test('attachment errors roll back scene and render hooks for both entry points', async () => {
  const failure = new Error('host invalidation failed')
  const sync = host(() => {throw failure})
  expect(() => synchronousTiles(url).attach(sync.context)).toThrow(failure)
  expect(sync.scene.children).toEqual([sync.sibling])
  expect([...sync.beforeRender]).toEqual([sync.existingUpdate])

  const reported = deferred<unknown>(), errors: unknown[] = []
  const lazy = host(() => {throw failure})
  const detach = lazyTiles(url, {onError(error) {errors.push(error); reported.resolve(error)}}).attach(lazy.context)
  try {
    expect(await reported.promise).toBe(failure)
    expect(errors).toEqual([failure])
    expect(lazy.scene.children).toEqual([lazy.sibling])
    expect([...lazy.beforeRender]).toEqual([lazy.existingUpdate])
  } finally {
    detach?.()
  }
})

test('an invalid local tileset reaches onError and detaching removes its load listener', async () => {
  const loaded = deferred<void>(), reported = deferred<unknown>(), errors: unknown[] = []
  const {context, scene, sibling, beforeRender, existingUpdate} = host(() => loaded.resolve(undefined))
  const detach = lazyTiles('data:application/json,not-json', {onError(error) {errors.push(error); reported.resolve(error)}}).attach(context)
  try {
    await loaded.promise
    const tiles = attachedRenderer(scene)
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const render of beforeRender) render()
      expect(await reported.promise).toBeInstanceOf(SyntaxError)
      expect(log).toHaveBeenCalledTimes(1)
      detach?.()
      tiles.dispatchEvent({type: 'load-error', error: new Error('late'), tile: null, url})
      expect(errors).toHaveLength(1)
    } finally {
      log.mockRestore()
    }
  } finally {
    detach?.()
  }
  expect(scene.children).toEqual([sibling])
  expect([...beforeRender]).toEqual([existingUpdate])
})
