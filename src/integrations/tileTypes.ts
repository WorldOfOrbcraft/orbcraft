/** Host surface used by the lazy 3D Tiles entry, independent of optional engine declarations. */
export interface TilesContext {
  /** At runtime this is the Three.js scene group. The tile object stays internal. */
  scene: {add(object: never): unknown; remove(object: never): unknown}
  camera: {readonly isCamera: boolean}
  /** At runtime the renderer accepts a Three.js vector and writes its size into it. */
  renderer: {getSize(target: never): unknown}
  invalidate(): void
  beforeRender: Set<() => void>
}

export interface TilesOptions {
  errorTarget?: number
  /** Cache byte target per layer. Default 128 MiB. */
  maxBytes?: number
  /** Reports tile and tileset load failures, and asynchronous attachment failures on the lazy entry. */
  onError?: (error: unknown) => void
}
