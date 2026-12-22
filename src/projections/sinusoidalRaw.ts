import type {RawRows} from '../core/rawRows'

/** A raw projection with its inverse and its row-by-row arithmetic. */
export interface RowedRaw {
  (lambda: number, phi: number): [number, number]
  invert(x: number, y: number): [number, number]
  rows(): RawRows
}

/** d3-geo-projection's sinusoidal raw projection (sinusoidal.js), with its inverse. */
export function sinusoidalRaw(): RowedRaw {
  const raw = ((lambda: number, phi: number) => [lambda * Math.cos(phi), phi]) as RowedRaw
  raw.invert = (x: number, y: number) => [x / Math.cos(y), y]
  raw.rows = () => {
    let inverse = 1, forward = 1
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) { rows.phi = y; inverse = Math.cos(y) },
      lambda: x => x / inverse,
      at(phi) { rows.y = phi; forward = Math.cos(phi) },
      x: lambda => lambda * forward,
    }
    return rows
  }
  return raw
}
