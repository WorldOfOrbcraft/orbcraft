import earcut from 'earcut'
import {convexTriangles} from './triangulate'

export function triangulate(xy: number[], holes: number[]) {
  return convexTriangles(xy, holes) ?? earcut(xy, holes)
}
