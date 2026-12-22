import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {DEG, RAD} from '../core/angles'

export interface StandardParallelProjection extends GeoProjection {
  parallel(): number
  parallel(value: number): this
}

/** Change the shape in place so that camera, scale, and clipping settings survive a parallel change. */
export function standardParallelProjection(raw: (parallel: number) => GeoRawProjection, latitude: number, scale: number): StandardParallelProjection {
  const mutate: (parallel: number) => GeoProjection = geoProjectionMutator(raw)
  let parallel = latitude * RAD
  const projection = mutate(parallel).scale(scale) as StandardParallelProjection
  function setParallel(): number
  function setParallel(value: number): StandardParallelProjection
  function setParallel(value?: number) {
    if (arguments.length === 0) return parallel * DEG
    parallel = Number(value) * RAD
    mutate(parallel)
    return projection
  }
  projection.parallel = setParallel
  return projection
}
