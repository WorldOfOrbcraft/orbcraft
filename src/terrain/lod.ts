export interface CubeNode {face: number; level: number; x: number; y: number}
export type Vec3 = [number, number, number]
export function cubeDirection(face: number, u: number, v: number): Vec3 {
  const a = 2 * u - 1, b = 2 * v - 1
  const p: Vec3 = face === 0 ? [1, b, -a] : face === 1 ? [-1, b, a] : face === 2 ? [a, 1, -b] : face === 3 ? [a, -1, b] : face === 4 ? [a, b, 1] : [-a, b, -1]
  const length = Math.hypot(p[0], p[1], p[2])
  return [p[0] / length, p[1] / length, p[2] / length]
}
export function nodeId(node: CubeNode): string {return `${node.face}/${node.level}/${node.x}/${node.y}`}
/** Complete six-face coverage with a hard chunk budget; nearest nodes split first. */
export function selectCubeLod(camera: Vec3, viewportHeight: number, maxLevel = 6, maxChunks = 96, targetPixels = 190): CubeNode[] {
  const nodes: CubeNode[] = Array.from({length: 6}, (_, face) => ({face, level: 0, x: 0, y: 0}))
  function score(node: CubeNode) {const size = 2 ** -node.level, p = cubeDirection(node.face, (node.x + .5) * size, (node.y + .5) * size); const distance = Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]); return viewportHeight * size / Math.max(.01, distance)}
  // The score of a node stays what it is while others are split: it is worked out once, when the node is made.
  const scores = nodes.map(score)
  while (nodes.length + 3 <= maxChunks) {
    let best = -1, maximum = targetPixels
    for (let i = 0; i < nodes.length; i++) if (scores[i] > maximum && nodes[i].level < maxLevel) {maximum = scores[i]; best = i}
    if (best < 0) break
    const node = nodes.splice(best, 1)[0]
    scores.splice(best, 1)
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const child = {face: node.face, level: node.level + 1, x: 2 * node.x + x, y: 2 * node.y + y}
      nodes.push(child); scores.push(score(child))
    }
  }
  return nodes
}
