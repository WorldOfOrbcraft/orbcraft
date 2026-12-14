import {prepare, type Production} from './scene'
import {vertexAt} from './topology'

/**
 * Level-of-detail chain by exact grid decimation: level k uses every 2^k-th node of the finest grid,
 * so every coarse vertex carries the finest elevation and colour unchanged (no resampling).
 * Stops before `segments` would drop below 12 or become odd. The first level is the input scene.
 */
export function lodChain(scene: Production, levels = 4): Production[] {
  if (!Number.isInteger(levels) || levels < 1 || levels > 8) throw RangeError('Invalid LOD level count')
  const n = scene.settings.segments, heights = scene.elevations, colors = scene.mesh.colors
  if (!heights) throw Error('LOD chain needs original elevations')
  const chain = [scene]
  for (let s = n/2; chain.length < levels && s >= 12 && s % 2 === 0 && n % s === 0; s /= 2) {
    const node = (lon: number, lat: number) => vertexAt(n,Math.round((90-lat)/180*(n/2)),Math.round((lon+180)/360*n))
    const level = prepare({...scene.settings, segments: s, edits: [], source: undefined}, undefined, {
      plugins: scene.plugins,
      sample(lon, lat) {
        const h = heights[node(lon,lat)]
        return Number.isNaN(h) ? null : h
      },
      color(_h, lon, lat) {
        const v = 3*node(lon,lat)
        return colors[v] << 16 | colors[v+1] << 8 | colors[v+2]
      },
    })
    level.source = scene.source
    if (scene.sourceId) { level.sourceId = scene.sourceId; level.data = scene.data } else { delete level.sourceId; delete level.data }
    chain.push(level)
  }
  return chain
}
