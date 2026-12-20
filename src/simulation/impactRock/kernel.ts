// 0.44: the impact rock kernel (native/compute/impact_rock.rs, about 26 kB of gzip) is a chunk of its own, imported on
// demand, so `createImpactRockPainter` no longer carries it in the first load of `./simulation/impact-rock`. Until the
// chunk has loaded every field bake runs the TypeScript passes, which give the same bits.
import {hasWasm, preferKernel, type KernelBackend, type KernelLoadOptions} from '../../native/compute'
import {IMPACT_ROCK_NATIVE_COLD_PIXELS} from '../../native/cold'

type ImpactRockKernel = typeof import('../../native/impactRock')
let kernel: ImpactRockKernel | undefined, loading: Promise<ImpactRockKernel> | undefined

/**
 * Load the impact rock kernel's module (a separate chunk, compiled on its first large bake). Resolves to false where
 * the realm has no WebAssembly; rejects if the chunk cannot be fetched, after which a later call tries again. A page
 * that wants the kernel from its first close-up awaits this once; otherwise the first large bake starts it. 0.45:
 * `{compile: true}` also compiles and instantiates the WebAssembly (asynchronously) and resolves to whether it did; `preloadKernels`
 * of `./view` does this in idle time.
 */
export function loadImpactRockKernel(options: KernelLoadOptions = {}): Promise<boolean> {
  if (!hasWasm()) return Promise.resolve(false)
  loading ??= import('../../native/impactRock').then(module => kernel = module, error => {loading = undefined; throw error})
  return loading.then(module => options.compile ? module.prepareImpactRockKernel() : true)
}
/** True once `loadImpactRockKernel` has loaded the kernel's module. */
export const impactRockKernelLoaded = (): boolean => !!kernel

/** The kernel module for the field bake of a `side` × `side` sprite, or undefined for the TypeScript passes. A bake
 * that would use the kernel before it is loaded starts loading it. */
export function impactRockKernelFor(side: number, preference?: KernelBackend): ImpactRockKernel | undefined {
  if (kernel) return kernel.useImpactRockNative(side, preference) ? kernel : undefined
  if (preferKernel(preference, side * side >= IMPACT_ROCK_NATIVE_COLD_PIXELS)) loadImpactRockKernel().catch(() => {})
  return undefined
}

/** Instance memory (0 when none is held), peak memory, kernel calls and instances dropped for size; zeros before the
 * kernel is loaded. */
export function impactRockKernelStats(): ReturnType<ImpactRockKernel['impactRockKernelStats']> {
  return kernel ? kernel.impactRockKernelStats() : {bytes: 0, calls: 0, dropped: 0, peakBytes: 0}
}
/** Drops the kernel instance so the host can reclaim its memory; the next large bake instantiates the module again. */
export function releaseImpactRockKernel(): void {
  kernel?.releaseImpactRockKernel()
}
