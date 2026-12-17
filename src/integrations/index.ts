import type {OrbModule} from '../core/modules'
import {attachTiles, notifyTilesError} from './tileLayer'
import type {TilesContext, TilesOptions} from './tileTypes'
export * from './bridges'
export type {TilesContext, TilesOptions} from './tileTypes'

/** Load the optional renderer on attachment. Use ./integrations/tiles for synchronous attachment. */
export function tiles3DModule(url: string, options: TilesOptions = {}): OrbModule<TilesContext> {
  return {id: `3d-tiles:${url}`, attach(context) {
    let disposed = false, detach: (() => void) | undefined
    void Promise.all([import('3d-tiles-renderer/three'), import('3d-tiles-renderer/core')]).then(([module, core]) => {
      if (disposed) return
      const release = attachTiles(module.TilesRenderer, core.LRUCache, url, context, options)
      if (disposed) release()
      else detach = release
    }).catch(error => {
      if (disposed) return
      if (options.onError) notifyTilesError(options.onError, error)
      else console.error('Orbcraft 3D Tiles attachment failed', error)
    })
    return () => {
      if (disposed) return
      disposed = true
      detach?.()
    }
  }}
}
