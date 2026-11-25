import {TilesRenderer} from '3d-tiles-renderer/three'
import type {Camera, Group, WebGLRenderer} from 'three'
import type {OrbModule} from '../core/modules'
export interface TilesContext {scene: Group; camera: Camera; renderer: WebGLRenderer; invalidate(): void; beforeRender: Set<() => void>}
/** One renderer/camera owned by the host. Tile coordinates and units stay explicit. */
export function tiles3DModule(url: string, options = {errorTarget: 12, maxBytes: 128 * 1024 * 1024}): OrbModule<TilesContext> {
  return {id: `3d-tiles:${url}`, attach(context) {
    const tiles = new TilesRenderer(url); tiles.errorTarget = options.errorTarget; tiles.lruCache.maxBytesSize = options.maxBytes
    tiles.setCamera(context.camera); context.scene.add(tiles.group)
    const update = () => {tiles.setResolutionFromRenderer(context.camera, context.renderer); tiles.update()}
    const redraw = () => context.invalidate()
    tiles.addEventListener('needs-update', redraw); context.beforeRender.add(update); context.invalidate()
    return () => {context.beforeRender.delete(update); tiles.removeEventListener('needs-update', redraw); context.scene.remove(tiles.group); tiles.dispose()}
  }}
}
