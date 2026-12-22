import type {Camera} from '../core/types'
import type {ExternalBackend} from './backend'
import type {QualityOptions} from '../core/quality'

/** Compatibility entry. Load Three only when a globe is mounted. */
export async function mountThreeGlobe(container: HTMLElement, view: Camera, quality?: QualityOptions): Promise<ExternalBackend> {
  const {mountOrbcraftGlobe} = await import('./three-globe-orbcraft')
  return mountOrbcraftGlobe(container, view, quality)
}
