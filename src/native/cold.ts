// Break-even sizes of the kernels whose modules load on demand (0.44). The light entries decide from these when to
// fetch a kernel's chunk, without importing the kernel. docs/disc-relief-native.md and docs/impact-rock-native.md
// have the measurements.

/**
 * Grids of at least this many cells compile the disc relief kernel on first use. Compiling costs about 4 ms once per
 * realm; below 512 × 256 the TypeScript visitor finishes sooner on a cold start (Bun/JSC; V8 crosses over near
 * 256 × 128). Once compiled, the kernel is the faster path for every size measured (16 × 8 up), so any grid uses it.
 */
export const DISC_RELIEF_NATIVE_COLD_CELLS = 512 * 256
/**
 * Sprites of at least this many pixels compile the impact rock kernel on first use (side 128, a radius of about
 * 51 px). Below it a cold TypeScript bake finishes before the module would have compiled and tiered up (JSC breaks
 * even near side 121–162, V8 near 96). Once compiled, every size uses the kernel.
 */
export const IMPACT_ROCK_NATIVE_COLD_PIXELS = 128 * 128
