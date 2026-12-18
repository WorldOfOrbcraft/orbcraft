import {ringWidth, type RingProfile} from '../ringProfile'

// Thumbnail framing for planet discs (docs/disc-portrait.md). A portrait cell is a square of `tile` device pixels with
// the body drawn at its centre. Everything a disc paints must stay inside the cell, with a clear margin, whatever the
// body is: a bare sphere, an atmosphere, a measured ring system or a star with its corona. The reach below is what the
// two renderers actually paint, not the conservative scissor of `createPlanetDiscs` (which may extend past the cell
// over pixels that stay transparent).
//
// Reaches are in body radii and come from the drawing code:
//   star corona      the shader's `edge` factor fades to zero at one radius outside the limb; the canvas gradient ends at 2 R.
//   rings            `ringProfile.outer`, or 1.93 for the generated rings (naturalRings returns nothing beyond it).
//   atmosphere       the canvas limb halo, 1 + min(.38, 6 (.011 + .03 a)); the GPU shell is thinner, so this bounds both.

/** The fields of a `PlanetDisc` that decide how far its picture reaches. A `PlanetDisc` satisfies it. */
export interface PortraitSubject {
  /** Generated rings (`PlanetDisc.rings`). Measured rings need `ringProfile` as well. */
  rings?: boolean
  /** Measured annulus in equatorial radii. Only `inner`, `outer` and the bins are read; the profile is validated. */
  ringProfile?: Pick<RingProfile, 'inner' | 'outer' | 'maxDepth' | 'rgba'>
  /** Limb atmosphere 0..1; the disc default, 0.48, when absent. Ignored for emissive bodies. */
  atmosphere?: number
  /** A light source: the corona reaches two radii. */
  emissive?: boolean
}

export interface PortraitOptions {
  /** Clear border around everything painted, in device pixels. Default 2: the limb's antialiasing and a hard ring edge. */
  margin?: number
  /** Largest body radius as a fraction of the cell. Default 0.45: a bare sphere leaves a small gutter. */
  limit?: number
}

export interface PortraitFrame {
  /** Body radius in device pixels; pass it as `PlanetDisc.radius` with the disc centred in the cell. */
  radius: number
  /** Furthest painted distance from the centre, in body radii. */
  reach: number
  /** Body diameter divided by the cell side. */
  fill: number
  /** Painted extent divided by the cell side, at most 1 - 2 margin / tile. */
  extent: number
}

/** The corona's extent in radii: `g` fades out at `edge` = 1 in the shader and the canvas gradient ends at 2 R. */
export const portraitCoronaReach = 2
/** Outer radius of rings without a `ringProfile`. */
export const portraitDefaultRingOuter = 1.93

const DEFAULT_ATMOSPHERE = 0.48
const DEFAULT_MARGIN = 2
const DEFAULT_LIMIT = 0.45

function atmosphereReach(atmosphere: number | undefined) {
  const a = Math.min(1, Math.max(0, Number.isFinite(atmosphere) ? atmosphere! : DEFAULT_ATMOSPHERE))
  return a > 0 ? 1 + Math.min(.38, 6 * (.011 + .03 * a)) : 1
}

/**
 * How far the picture of `subject` reaches from the centre of the body, in body radii (>= 1). The largest of the
 * corona (emissive), the ring annulus and the atmosphere halo. A malformed `ringProfile` throws, as drawing it would.
 */
export function planetPortraitReach(subject: PortraitSubject): number {
  let reach = subject.emissive ? portraitCoronaReach : atmosphereReach(subject.atmosphere)
  if (subject.rings) {
    const profile = subject.ringProfile
    if (profile) ringWidth(profile as RingProfile)
    reach = Math.max(reach, profile ? profile.outer : portraitDefaultRingOuter)
  }
  return reach
}

/** The framing of `subject` in a `tile`-pixel square cell: radius, reach and how much of the cell each takes. */
export function planetPortrait(subject: PortraitSubject, tile: number, options: PortraitOptions = {}): PortraitFrame {
  if (!(tile > 0) || !Number.isFinite(tile)) throw new RangeError('Portrait tile must be a positive finite size')
  const margin = options.margin ?? DEFAULT_MARGIN
  const limit = options.limit ?? DEFAULT_LIMIT
  if (!(margin >= 0) || !(2 * margin < tile)) throw new RangeError('Portrait margin must leave room inside the tile')
  if (!(limit > 0) || !(limit <= 0.5)) throw new RangeError('Portrait limit must be a fraction of the tile up to 0.5')
  const reach = planetPortraitReach(subject)
  const radius = Math.min(limit * tile, (tile / 2 - margin) / reach)
  return {radius, reach, fill: 2 * radius / tile, extent: 2 * radius * reach / tile}
}

/**
 * Body radius, in device pixels, at which everything `subject` paints stays `margin` pixels inside a `tile`-pixel
 * square cell centred on the body: the full corona of a star, the whole measured ring, the atmosphere's limb. It is
 * the largest such radius, up to `limit` of the cell.
 */
export function planetPortraitRadius(subject: PortraitSubject, tile: number, options?: PortraitOptions): number {
  return planetPortrait(subject, tile, options).radius
}
