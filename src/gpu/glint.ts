// Sun glint on open water (docs/render-realism-0280.md).

/**
 * GGX width of the sun glint on open water from Cox & Munk's (1954) clean-surface slope statistics: mean square slope
 * σ² = 0.003 + 0.00512·U for a wind speed U in m/s at 12.5 m, taken as the isotropic Beckmann/GGX α = σ (Walter et
 * al. 2007 match the two lobes near normal incidence).
 */
export function coxMunkAlpha(windMs: number) {
  if (!(windMs >= 0 && Number.isFinite(windMs))) throw new RangeError('Wind speed must be a finite number of m/s ≥ 0')
  return Math.sqrt(.003 + .00512 * windMs)
}

/** Default sea-surface wind for the glint, m/s (the global mean over the oceans is about 7 m/s). */
export const GLINT_WIND_MS = 7

/** Squared GGX width at the default wind, as the disc and Canvas materials use it. */
export const GLINT_ALPHA2 = /* @__PURE__ */ defaultAlpha2()
// 0.46: a function called once, so that a bundler can drop the computation when nothing uses it.
function defaultAlpha2() {return coxMunkAlpha(GLINT_WIND_MS) ** 2}
