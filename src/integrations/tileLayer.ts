import type {Camera, Group, WebGLRenderer} from 'three'
import type {TilesContext, TilesOptions} from './tileTypes'

export interface EngineTilesContext extends TilesContext {
  scene: Group
  camera: Camera
  renderer: WebGLRenderer
}

export function notifyTilesError(callback: NonNullable<TilesOptions['onError']>, error: unknown) {
  try {callback(error)} catch (handlerError) {console.error('Orbcraft 3D Tiles error handler failed', handlerError)}
}

export function attachTiles(Renderer: typeof import('3d-tiles-renderer/three').TilesRenderer,
  Cache: typeof import('3d-tiles-renderer/core').LRUCache, url: string, host: TilesContext,
  {errorTarget = 12, maxBytes = 128 * 1024 * 1024, onError}: TilesOptions) {
  // Only this optional bridge needs the concrete engine types.
  const context = host as EngineTilesContext
  const tiles = new Renderer(url)
  let disposed = false
  const update = () => {
    if (disposed) return
    tiles.setResolutionFromRenderer(context.camera, context.renderer)
    tiles.update()
  }
  const redraw = () => {if (!disposed) context.invalidate()}
  const loadError = ({error}: {error: unknown}) => {if (!disposed && onError) notifyTilesError(onError, error)}
  const detach = () => {
    if (disposed) return
    disposed = true
    context.beforeRender.delete(update)
    tiles.removeEventListener('needs-update', redraw)
    if (onError) tiles.removeEventListener('load-error', loadError)
    try {context.scene.remove(tiles.group)} finally {tiles.dispose()}
  }
  try {
    tiles.errorTarget = errorTarget
    const cache = new Cache(), priority = tiles.lruCache.unloadPriorityCallback
    if (priority) cache.unloadPriorityCallback = priority
    cache.minBytesSize = Math.min(cache.minBytesSize, Math.max(0, Math.floor(maxBytes * (cache.minBytesSize / cache.maxBytesSize))))
    cache.maxBytesSize = maxBytes
    tiles.lruCache = cache
    tiles.setCamera(context.camera)
    context.scene.add(tiles.group)
    tiles.addEventListener('needs-update', redraw)
    if (onError) tiles.addEventListener('load-error', loadError)
    context.beforeRender.add(update)
    context.invalidate()
  } catch (error) {
    detach()
    throw error
  }
  return detach
}
