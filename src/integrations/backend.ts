import type {Camera, VectorLayer} from '../core/types'
export interface ExternalBackend {setCamera(view: Camera): void; setVectors(layers: readonly VectorLayer[]): void; dispose(): void}
