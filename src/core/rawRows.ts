/**
 * A pseudocylindrical raw projection row by row (0.33), each value the same double as the raw projection's own calls.
 * Fields are written by `row` and `at`, so that the per-pixel calls take one division or product.
 */
export interface RawRows {
  /** Takes raw y for the inverse; `phi` becomes `raw.invert(x, y)[1]`, the same for every x. */
  row(y: number): void
  phi: number
  /** `raw.invert(x, y)[0]` for the y given to `row`. */
  lambda(x: number): number
  /** Takes the latitude φ for the forward map; `y` becomes `raw(λ, φ)[1]`, the same for every λ. */
  at(phi: number): void
  y: number
  /** `raw(λ, φ)[0]` for the φ given to `at`. */
  x(lambda: number): number
}
