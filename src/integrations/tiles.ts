import {TilesRenderer} from '3d-tiles-renderer/three'
import {LRUCache} from '3d-tiles-renderer/core'
import type {OrbModule} from '../core/modules'
import {attachTiles, type EngineTilesContext} from './tileLayer'
import type {TilesOptions} from './tileTypes'
export type {EngineTilesContext as TilesContext} from './tileLayer'
export type {TilesOptions} from './tileTypes'
/** One renderer/camera owned by the host. Tile coordinates and units stay explicit. */
export function tiles3DModule(url: string, options: TilesOptions = {}): OrbModule<EngineTilesContext> {
  return {id: `3d-tiles:${url}`, attach: context => attachTiles(TilesRenderer, LRUCache, url, context, options)}
}
