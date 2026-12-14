import type {CheckIssue} from './plugins'
import {frameCount} from './timeline'
import type {Production} from './scene'

export function vertexAt(n: number, row: number, column: number) {
  if (row === 0) return 0
  if (row === n/2) return 1 + n*(n/2-1)
  return 1 + (row-1)*n + column%n
}
export function visitFaces(n: number, face: (a: number,b: number,c: number) => void) {
  for (let j = 0; j < n/2; j++) for (let i = 0; i < n; i++) {
    const a = vertexAt(n,j,i), b = vertexAt(n,j,i+1), c = vertexAt(n,j+1,i), d = vertexAt(n,j+1,i+1)
    if (j > 0) face(a,c,b)
    if (j+1 < n/2) face(b,c,d)
  }
}

/**
 * Count oriented edge uses, including the longitude seam and both pole fans. `topology` reports
 * whether the indices match {@link visitFaces} exactly (`canonical`) or needed the general edge audit.
 * Registered check plugins run afterwards; any issue makes the report invalid.
 */
export function inspect(scene: Production) {
  const {positions,indices} = scene.mesh, vertices = positions.length/3
  const n = scene.settings.segments
  let regular = vertices === 2+n*(n/2-1) && indices.length === (vertices-2)*6
  if (regular) {
    let at = 0
    visitFaces(n,(a,b,c) => {
      if (indices[at] !== a || indices[at+1] !== b || indices[at+2] !== c) regular = false
      at += 3
    })
  }
  // Exact canonical connectivity proves pairing. Reordered and edited meshes use the general audit.
  const edges = regular ? null : new Map<number,number>()
  let inverted = 0
  for (let i = 0; i < indices.length; i += 3) {
    if (edges) for (let j = 0; j < 3; j++) {
      const a = indices[i+j], b = indices[i+(j+1)%3]
      if (a >= vertices || b >= vertices) throw RangeError('Invalid triangle index')
      const key = Math.min(a,b)*vertices+Math.max(a,b)
      const direction = a < b ? 1 : -1
      const prior = edges.get(key)
      edges.set(key, prior === undefined ? direction : prior === -direction ? 0 : 2)
    }
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3, p = positions
    const volume = p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1]) + p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2]) + p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c])
    if (!(volume > 0)) inverted++
  }
  let badEdges = 0
  if (edges) for (const balance of edges.values()) if (balance !== 0) badEdges++
  const faces = indices.length/3, euler = vertices-(edges?.size ?? indices.length/2)+faces
  const issues: CheckIssue[] = []
  for (const plugin of scene.plugins?.list('check') ?? [])
    for (const message of plugin.check(scene)) issues.push({check: plugin.id, message})
  return {vertices, faces, badEdges, inverted, euler, valid: !badEdges && !inverted && euler === 2 && !issues.length,
    topology: regular ? 'canonical' as const : 'audited' as const, issues,
    missingSamples: scene.missing, extentM: scene.extentM, source: scene.source, frames: frameCount(scene.settings)}
}
