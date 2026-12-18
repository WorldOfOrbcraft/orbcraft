// Tidally elongated figures for the Three globe (docs/render-0290.md §6), the discs and the Canvas fallback
// (docs/render-0300.md §1).
//
// A homogeneous fluid body of mass m and mean radius R at distance d from a mass M settles into the equilibrium
// tide: radial displacement h₂·(W₂/g) with Love number h₂ = 5/2 and W₂/g = (M/m)(R/d)³·R·P₂(cos θ) (Love 1911;
// Murray & Dermott 1999, "Solar System Dynamics", §4.11). θ is measured from the axis toward M, so the long semiaxis
// exceeds the short ones by (a − c)/R = (15/4)(M/m)(R/d)³: the "3.75 / 2.455³" of the fluid Roche limit.
// To first order the figure is a prolate spheroid a = R(1 + 2e/3), b = c = R(1 − e/3), e = (a − c)/R, which keeps
// the volume. Close to the Roche limit a real fluid body is a triaxial Roche ellipsoid (Chandrasekhar 1969,
// "Ellipsoidal figures of equilibrium", ch. 8; about 1 : 0.51 : 0.48 at the limit); pass those ratios explicitly.

export type Vec3 = readonly [number, number, number]

export interface TidalFigure {
  /** Body-fixed unit direction of the long axis (toward the primary). */
  readonly axis: Vec3
  /** Discs only: see `ViewTidalFigure`. */
  readonly direction?: undefined
  /** (a − c) / R, the linear prolate figure; or give `ratios`. */
  readonly elongation?: number
  /** Semiaxes along `axis`, along `across` and along their cross product, relative to the long one (first must be 1). */
  readonly ratios?: Vec3
  /** Body-fixed direction of the middle axis (projected perpendicular to `axis`). Default: the direction of motion
   * is unknown, so the one perpendicular to `axis` closest to the equator. */
  readonly across?: Vec3
}

/**
 * A tidal figure whose axes are given in view coordinates (0.32), the axes of `PlanetDisc.fracture.direction`: +x to
 * the right, +y up, +z toward the viewer; on a disc with a `lens`, the camera axes of that lens. The disc turns it into
 * the body-fixed `TidalFigure` it draws through its own `lens.axes`, `pitch` and `angle`, so the long axis stays on the
 * view direction while the body spins. Only discs take it (`PlanetDisc.tide`); `PlanetObject.setTide` stays body-fixed.
 */
export interface ViewTidalFigure {
  /** View direction of the long axis (toward the primary, or along a tidal tear). Need not be unit. */
  readonly direction: Vec3
  /** As `TidalFigure.elongation`. */
  readonly elongation?: number
  /** As `TidalFigure.ratios`. */
  readonly ratios?: Vec3
  /** View direction of the middle axis (projected perpendicular to `direction`). Default as `TidalFigure.across`: the
   * body-fixed perpendicular closest to the equator. */
  readonly across?: Vec3
  /** A figure names its long axis once: `axis` (body-fixed) or `direction` (view). Both is invalid and draws a sphere. */
  readonly axis?: undefined
}

/** What `PlanetDisc.tide` takes: a body-fixed figure (0.30) or one in view coordinates (0.32). */
export type DiscTidalFigure = TidalFigure | ViewTidalFigure

/** Whether a disc figure is given in view coordinates. */
export function isViewTide(tide: DiscTidalFigure): tide is ViewTidalFigure {
  return (tide as ViewTidalFigure).direction !== undefined
}

/** (a − c)/R of the equilibrium tide for a fluid body: (15/4)(M/m)(R/d)³. */
export function equilibriumElongation(primaryOverBody: number, distanceOverRadius: number) {
  if (!(primaryOverBody > 0 && distanceOverRadius > 1) || !Number.isFinite(primaryOverBody * distanceOverRadius))
    throw new RangeError('Tide needs a positive mass ratio and a distance beyond the radius')
  return 3.75 * primaryOverBody / distanceOverRadius ** 3
}

/** Semiaxis ratios (long axis 1) of the linear prolate figure, and the long semiaxis over the mean radius. */
export function prolateTide(elongation: number): {ratios: Vec3; longOverMean: number} {
  if (!(elongation >= 0 && elongation < 1.2)) throw new RangeError('Linear tidal elongation must be in [0, 1.2)')
  const a = 1 + 2 * elongation / 3, c = 1 - elongation / 3
  return {ratios: [1, c / a, c / a], longOverMean: a}
}

/**
 * Rows of the rotation from body-fixed local axes (+X 90° E, +Y north, +Z 0° E) to the figure's own axes in the same
 * layout, with the long axis on the figure's +Z (0° E), the middle on +X (90° E) and the short on +Y (north), plus the
 * semiaxes for `PlanetObject.setReferenceAxes` order (0° E, 90° E, north).
 */
export function tidalFrame(tide: TidalFigure): {rows: [Vec3, Vec3, Vec3]; axes: Vec3} {
  const norm = (v: readonly number[]) => {const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l] as [number, number, number]}
  if (tide.direction !== undefined) throw new RangeError('A view-direction tide needs a disc pose: resolve it with bodyTidalFigure')
  if (!tide.axis?.every(Number.isFinite) || !(Math.hypot(...tide.axis) > 0)) throw new RangeError('Tidal axis must be a finite non-zero vector')
  const z = norm(tide.axis)
  // Middle axis: the requested direction, else the horizontal perpendicular (closest to the equator), else +X.
  let guess: readonly number[] = tide.across ?? [z[2], 0, -z[0]]
  const along = guess[0] * z[0] + guess[1] * z[1] + guess[2] * z[2]
  let x = [guess[0] - along * z[0], guess[1] - along * z[1], guess[2] - along * z[2]]
  if (!(Math.hypot(x[0], x[1], x[2]) > 1e-9)) {guess = Math.abs(z[0]) < .9 ? [1, 0, 0] : [0, 0, 1]; const k = guess[0] * z[0] + guess[2] * z[2]; x = [guess[0] - k * z[0], -k * z[1], guess[2] - k * z[2]]}
  const xn = norm(x)
  const y: Vec3 = [z[1] * xn[2] - z[2] * xn[1], z[2] * xn[0] - z[0] * xn[2], z[0] * xn[1] - z[1] * xn[0]]
  const ratios = tide.ratios ?? prolateTide(tide.elongation ?? 0).ratios
  if (ratios[0] !== 1 || !(ratios[1] > .2 && ratios[1] <= 1 && ratios[2] > .2 && ratios[2] <= 1))
    throw new RangeError('Tidal ratios must start with 1 and stay in (0.2, 1]')
  return {rows: [xn, y, z], axes: [ratios[0], ratios[1], ratios[2]]}
}

/**
 * The figure as two symmetric body-fixed 3×3 matrices, column-major (WebGL `uniformMatrix3fv` order): `forward` maps
 * the unit sphere onto the figure (long semiaxis 1) and `inverse` maps the figure back onto the unit sphere. A ray
 * mapped by `inverse` meets the unit sphere at u; the surface point is `forward`·u and its outward normal is along
 * `inverse`·u (the gradient of |inverse·x|²).
 */
export function tidalMatrices(tide: TidalFigure): {forward: Float32Array; inverse: Float32Array} {
  const {rows, axes} = tidalFrame(tide)
  // Figure axes x (middle), y (short), z (long) carry the semiaxes axes[1], axes[2], axes[0] = 1.
  const scale = [axes[1], axes[2], axes[0]]
  const forward = new Float32Array(9), inverse = new Float32Array(9)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let f = 0, g = 0
    for (let k = 0; k < 3; k++) {f += rows[k][i] * scale[k] * rows[k][j]; g += rows[k][i] / scale[k] * rows[k][j]}
    forward[j * 3 + i] = f; inverse[j * 3 + i] = g
  }
  return {forward, inverse}
}
