import type {FluidLayer} from './fluid'
import type {ForceGrid} from './grid'

/** Horizontal speed and compressive velocity jump in m/s. The integrator owns
 * staggered velocities. Opposing faces give the centre velocity by averaging,
 * and a net inward drop from the spherical divergence over one row spacing.
 * Only a reader pays for these diagnostics. Checkpoints store the faces. */
export function createCurrentReader(grid: ForceGrid, layer: Pick<FluidLayer, 'u' | 'v'>,
  wet: Uint8Array, revision: {wave: number}) {
  const {W, H, N, stride, dLatR, faceCos, meanCos} = grid
  const halfBand = Math.sin(.5 * dLatR)
  const {u, v} = layer
  let checked = -1, planes: {speed: Float32Array; jump: Float32Array} | undefined
  return () => {
    if (planes && checked === revision.wave) return planes
    const {speed, jump} = planes ??= {speed:new Float32Array(N), jump:new Float32Array(N)}
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], south = y + 1 < H
      // Compare the two components over a common span. Using the chord ratio
      // makes the longitude term cancel the change of face width exactly for
      // solid rotation, even when the east and west faces lie far apart.
      const zonal = halfBand / Math.sin(Math.PI * k / W)
      const cs = faceCos[y+1], cn = faceCos[y], invArea = 1 / meanCos[y]
      for (let x = 0; x < W; x++) {
        const i = row + x
        if (!wet[i]) {speed[i] = jump[i] = 0; continue}
        const uw = u[x < k ? i - k + W : i - k], ue = u[i]
        // The north component is positive northward on both faces. The polar boundaries are closed.
        const vs = south ? v[i + W] : 0, vn = y ? v[i] : 0
        const east2 = uw + ue, north2 = vs + vn
        speed[i] = .5 * Math.sqrt(east2 * east2 + north2 * north2)
        jump[i] = Math.max(0, ((uw - ue) * zonal + vs * cs - vn * cn) * invArea)
      }
    }
    checked = revision.wave
    return planes
  }
}
