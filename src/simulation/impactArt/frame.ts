// Shared per-frame state of the impact painters: the screen placement of one impact, the frame's budgets and the
// small pure helpers every layer uses. Nothing here touches the DOM.

export interface Placement {
  ox: number; oy: number
  Ux: number; Uy: number; Tx: number; Ty: number
  fu: number; P: number
  /** Projected size for the hot surface. Independent of the cap on long ejecta trajectories. */
  contact: number
  /** Minor over major axis of the contact-plane sheet as seen on screen. */
  minor: number
  /** Brightest allowed flash radius in px. */
  flashCap: number
  /** Shorter screen side in CSS px; caps streak lengths and soft volumes at close range. */
  short: number
  /** Particle depth against the host's spheres, when the host passed `ImpactView.depth`. */
  depth?: import('./depth').PlacedDepth
}

export interface Quality {
  chips?: Pick<import('../impactRock').ImpactRockPainter,'draw'>
  sparks: number; chunks: number; embers: number; glows: number
  /** Gradient fills left this frame; a hard cap, painters stop drawing glows at zero. */
  glowsLeft: number
  /** Pixel area left for glow fills this frame (dust has its own share), the raster cost of soft light. */
  areaLeft: number
  dustLeft: number
  /** Soft volume fills (plume puffs) left this frame; each reuses a gradient, so it is counted apart from glows. */
  puffsLeft: number
  /** Pixel area left for lit plume fills, apart from the glow area so plumes never starve the flash. */
  plumeLeft: number
  /** Flash multiplier of this frame from the area governor. */
  flash: number
  /** Light multiplier of additive and screen layers while several fresh hits overlap (1 for a single hit). */
  exposure: number
  /** Primitive count, for tests and the perf tool. */
  drawn: number
}

export const TAU = Math.PI * 2
export const attack = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)

/** A repeatable number in [0, 1) for a seed and an index (per-frame painters keep no state). */
export function hash(seed: number, i: number): number {
  let h = Math.imul(seed ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b)
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Screen point at launch angle `a` (from +U), distance `d` contact units and seam offset along T. */
export function pointAt(L: Placement, a: number, d: number, seam: number, out: number[]) {
  const c = Math.cos(a) * L.fu, s = Math.sin(a)
  out[0] = L.ox + (c * L.Ux + s * L.Tx) * d * L.P + L.Tx * seam * L.P
  out[1] = L.oy + (c * L.Uy + s * L.Ty) * d * L.P + L.Ty * seam * L.P
}

/** On-screen angle of launch direction `a`. */
export const angleOf = (L: Placement, a: number) =>
  Math.atan2(Math.cos(a) * L.fu * L.Uy + Math.sin(a) * L.Ty, Math.cos(a) * L.fu * L.Ux + Math.sin(a) * L.Tx)
