import type {FluidLayer} from './fluid'
import type {ForceGrid} from './grid'

/** Horizontal speed and compressive velocity jump in m/s. The integrator owns
 * staggered velocities. Opposing faces give the centre velocity by averaging,
 * and a net inward drop from the spherical divergence over one row spacing.
 * Only a reader pays for these diagnostics. Checkpoints store the faces. */
export function createCurrentReader(grid: ForceGrid, layer: Pick<FluidLayer<Float32Array | Float64Array>, 'u' | 'v'>,
  wet: Uint8Array, revision: {wave: number}) {
  const {W, H, N, stride, dLatR, faceCos, meanCos} = grid
  const halfBand = Math.sin(.5 * dLatR)
  const {u, v} = layer
  // 0.29: a plane is created by its first read. Any read after a wave revision refreshes every plane created so far,
  // as the single shared plane pair did, so a held array stays current; a plane nobody has read (the speed of a
  // worker that publishes the jump alone) is never computed. Same expressions, so the values are unchanged.
  let checked = -1, speed: Float32Array | undefined, jump: Float32Array | undefined
  function refresh() {
    if (speed && jump) both(speed, jump)
    else if (jump) jumpOnly(jump)
    else if (speed) speedOnly(speed)
    checked = revision.wave
  }
  function both(speed: Float32Array, jump: Float32Array) {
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
  }
  function jumpOnly(jump: Float32Array) {
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], south = y + 1 < H
      const zonal = halfBand / Math.sin(Math.PI * k / W)
      const cs = faceCos[y+1], cn = faceCos[y], invArea = 1 / meanCos[y]
      for (let x = 0; x < W; x++) {
        const i = row + x
        if (!wet[i]) {jump[i] = 0; continue}
        const uw = u[x < k ? i - k + W : i - k], ue = u[i]
        const vs = south ? v[i + W] : 0, vn = y ? v[i] : 0
        jump[i] = Math.max(0, ((uw - ue) * zonal + vs * cs - vn * cn) * invArea)
      }
    }
  }
  function speedOnly(speed: Float32Array) {
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], south = y + 1 < H
      for (let x = 0; x < W; x++) {
        const i = row + x
        if (!wet[i]) {speed[i] = 0; continue}
        const uw = u[x < k ? i - k + W : i - k], ue = u[i]
        const vs = south ? v[i + W] : 0, vn = y ? v[i] : 0
        const east2 = uw + ue, north2 = vs + vn
        speed[i] = .5 * Math.sqrt(east2 * east2 + north2 * north2)
      }
    }
  }
  const readSpeed = () => {
    if (!speed) {speed = new Float32Array(N); checked = -1}
    if (checked !== revision.wave) refresh()
    return speed
  }
  const readJump = () => {
    if (!jump) {jump = new Float32Array(N); checked = -1}
    if (checked !== revision.wave) refresh()
    return jump
  }
  // Calling the reader creates both planes, as in 0.28.
  return Object.assign(() => {
    if (!speed || !jump) {speed ??= new Float32Array(N); jump ??= new Float32Array(N); checked = -1}
    if (checked !== revision.wave) refresh()
    return {speed, jump}
  }, {speed: readSpeed, jump: readJump})
}
