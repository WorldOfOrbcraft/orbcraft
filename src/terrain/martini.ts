import {batch} from '../native/compute'
import mesh from '../native/meshBinary'
const build=/* @__PURE__ */ batch(mesh)
/** RTIN error is measured in the same units as the supplied height samples. */
export function adaptiveTerrainMesh(values: Float32Array, gridSize: number, maxErrorM: number) {
  if (!Number.isInteger(gridSize) || values.length !== gridSize * gridSize || gridSize < 3 || ((gridSize - 1) & (gridSize - 2)) !== 0) throw Error('RTIN requires a square (2^n + 1) grid')
  const result=build(0,2+values.length,data=>{data.set([gridSize,maxErrorM??0]);data.set(values,2)})
  const end=1+result[0]
  return {vertices:new Uint16Array(result.subarray(1,end)), triangles:new Uint32Array(result.subarray(end))}
}
