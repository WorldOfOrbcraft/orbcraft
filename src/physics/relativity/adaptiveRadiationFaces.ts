type Axis = 0 | 1 | 2
export type RadiationPoint = readonly [number, number, number]
export type RadiationOctant = {level: number; index: RadiationPoint}
export type RadiationFace = {axis: Axis; left?: number; right?: number; area: number}

const radiationAxes = [0, 1, 2] as const

/** Tile each internal face once, using the smaller leaf's transverse area. */
export function radiationFaces(
  leaves: readonly RadiationOctant[],
  extent: RadiationPoint,
  periodic: readonly [boolean, boolean, boolean],
): RadiationFace[] {
  const faces: RadiationFace[] = []
  for (const axis of radiationAxes) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3
    const positive = new Map<string, number>(), negative = new Map<string, number>()
    const faceKey = (cell: RadiationOctant, side: 0 | 1, level: number) => {
      const n = 2 ** cell.level
      const edge = (cell.index[axis] + side) / n
      const plane = periodic[axis] && edge === 1 ? 0 : edge
      const scale = 2 ** (cell.level - level)
      return `${plane}/${level}/${Math.floor(cell.index[u]! / scale)}/${Math.floor(cell.index[v]! / scale)}`
    }
    const area = (level: number) => extent[u]! * extent[v]! * 4 ** -level
    for (const [i, cell] of leaves.entries()) {
      positive.set(faceKey(cell, 1, cell.level), i)
      negative.set(faceKey(cell, 0, cell.level), i)
    }
    for (const [i, cell] of leaves.entries()) {
      if (!periodic[axis] && cell.index[axis] === 0) {
        faces.push({axis, right: i, area: area(cell.level)})
      } else {
        for (let level = cell.level; level >= 0; level--) {
          const left = positive.get(faceKey(cell, 0, level))
          if (left === undefined) continue
          faces.push({axis, left, right: i, area: area(cell.level)})
          break
        }
      }
      if (!periodic[axis] && cell.index[axis] + 1 === 2 ** cell.level) {
        faces.push({axis, left: i, area: area(cell.level)})
      } else {
        // Equal-size faces were already emitted by the negative-side search.
        for (let level = cell.level - 1; level >= 0; level--) {
          const right = negative.get(faceKey(cell, 1, level))
          if (right === undefined) continue
          faces.push({axis, left: i, right, area: area(cell.level)})
          break
        }
      }
    }
  }
  return faces
}
