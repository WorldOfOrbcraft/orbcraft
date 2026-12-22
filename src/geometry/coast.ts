// Extracted from homo/shared/coast.ts; provenance in docs/extraction.json.
import type {MultiLineString, Position} from '../core/geojson'
import {douglasPeucker, keptPoints} from './simplify'
/** Display-only Douglas–Peucker LOD (`douglasPeucker` of `./simplify`, in projected units when `project` is given); source coordinates remain unchanged. */
export function simplifyCoast(shape: MultiLineString, tolerance: number, project?: (point: [number, number]) => [number, number] | null): MultiLineString {
  return {type: 'MultiLineString', coordinates: shape.coordinates.map(line => {
    if (line.length <= 2) return line
    const projected = project ? line.map(p => project([p[0], p[1]])) : line
    if (projected.some(p => !p || !p.every(Number.isFinite))) return line
    const coordinates = projected as Position[]
    if (project && line[0][0] === line.at(-1)![0] && line[0][1] === line.at(-1)![1]) {
      // A closed ring smaller than the tolerance on screen is left out.
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (const p of coordinates) {left = Math.min(left, p[0]); right = Math.max(right, p[0]); top = Math.min(top, p[1]); bottom = Math.max(bottom, p[1])}
      if (right - left < tolerance && bottom - top < tolerance) return []
    }
    return keptPoints(line, douglasPeucker(coordinates, tolerance))
  }).filter(line => line.length > 1)}
}
