// Seismic magnitude of an impact (0.50, docs/guides/world.md#physics-seismic). SI units.
//
// A share η of the impact energy E leaves as seismic waves (η ≈ 10⁻⁴: Schultz & Gault 1975, "Seismic effects from
// major basin formations on the Moon and Mercury", The Moon 12, 159). With the Gutenberg–Richter energy relation
// log₁₀ E_s = 1.5 M + 4.8 (E_s in J; Gutenberg & Richter 1956) the Richter magnitude is M = (log₁₀ ηE − 4.8) / 1.5.
// The Earth Impact Effects Program writes it for η = 10⁻⁴ as M = 0.67 log₁₀ E − 5.87 (Collins, Melosh & Marcus 2005,
// MAPS 40, 817, eq. 40), which this module returns at the default efficiency, to the published digits (0.67 rounds
// 2/3, so the round trip through `seismicEnergyJ` is within 0.1 in log₁₀ E_s); another η shifts it by
// 0.67 log₁₀(η / 10⁻⁴).
// Layers: the energy–magnitude relation is an empirical law; η is a model with about an order of magnitude of
// uncertainty (Collins et al.). Limits: no attenuation with distance, no site effects; a planet-scale collision is no
// point source and has no magnitude in this sense.

/** Seismic efficiency of Collins et al. 2005 (Schultz & Gault 1975). */
export const IMPACT_SEISMIC_EFFICIENCY = 1e-4

/** Richter magnitude of the seismic waves of an impact of `energyJ` (see the module notes). */
export function impactSeismicMagnitude(energyJ: number, efficiency = IMPACT_SEISMIC_EFFICIENCY): number {
  if (!(energyJ > 0 && Number.isFinite(energyJ)) || !(efficiency > 0 && efficiency <= 1))
    throw new RangeError('Seismic magnitude needs a finite positive energy and an efficiency in (0, 1]')
  const shift = efficiency === IMPACT_SEISMIC_EFFICIENCY ? 0 : .67 * Math.log10(efficiency / IMPACT_SEISMIC_EFFICIENCY)
  return .67 * Math.log10(energyJ) - 5.87 + shift
}

/** Seismic energy, J, of a Richter magnitude: 10^(1.5 M + 4.8) (Gutenberg & Richter 1956). */
export const seismicEnergyJ = (magnitude: number) => 10 ** (1.5 * magnitude + 4.8)
