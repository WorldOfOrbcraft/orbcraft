import {geoAzimuthalEqualAreaRaw, geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'

export function hammerRaw(coefficient: number): GeoRawProjection {
  if (coefficient === 1) return geoAzimuthalEqualAreaRaw
  if (coefficient === Infinity) {
    // Quartic authalic limit as the longitude compression tends to infinity.
    const limit: GeoRawProjection = (l,p) => [l * Math.cos(p) / Math.cos(p / 2), 2 * Math.sin(p / 2)]
    limit.invert = (x,y) => {
      const p = 2 * Math.asin(Math.min(1, Math.max(-1, y / 2)))
      return [x * Math.cos(p / 2) / Math.cos(p), p]
    }
    return limit
  }
  const raw: GeoRawProjection = (l,p) => {
    const xy = geoAzimuthalEqualAreaRaw(l / coefficient, p)
    xy[0] *= coefficient
    return xy
  }
  raw.invert = (x,y) => {
    const ll = geoAzimuthalEqualAreaRaw.invert!(x / coefficient, y)
    ll[0] *= coefficient
    return ll
  }
  return raw
}

interface Hammer extends GeoProjection {
  coefficient(): number
  coefficient(value: number): Hammer
}

export function hammerProjection() {
  const mutate: (n: number) => GeoProjection = geoProjectionMutator(hammerRaw)
  let coefficient = 2
  const projection = mutate(coefficient).scale(169.529) as Hammer
  function set(): number
  function set(value: number): Hammer
  function set(value?: number) {
    if (!arguments.length) return coefficient
    coefficient = Number(value)
    mutate(coefficient)
    return projection
  }
  projection.coefficient = set
  return projection
}
