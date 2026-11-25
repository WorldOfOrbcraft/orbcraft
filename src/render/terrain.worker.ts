import type {ElevationGrid} from '../terrain/grid'
import {renderTerrain, type TerrainFrame} from '../terrain/render'
let grid: ElevationGrid | null = null
self.onmessage = (event: MessageEvent<{type: 'grid'; grid: ElevationGrid} | {type: 'render'; frame: TerrainFrame}>) => {
  const message = event.data
  if (message.type === 'grid') {grid = message.grid; return}
  const {frame} = message
  try {
    if (!grid) throw new Error('Terrain grid has not been loaded')
    const rgba = renderTerrain(grid, frame)
    self.postMessage({type: 'frame', id: frame.id, width: frame.width, height: frame.height, rgba}, {transfer: [rgba.buffer]})
  } catch (error) {self.postMessage({type: 'error', id: frame.id, message: String(error)})}
}
