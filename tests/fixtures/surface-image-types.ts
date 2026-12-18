export type SurfaceImageKind = 'canvas' | 'element' | 'bitmap'
export interface SurfaceImageProbe {lon: number; lat: number; gpu: number[]; expected: number[]}
export interface SurfaceImageUploads {texImage: number; texSubImage: number; texStorage: number; mipmaps: number; textures: number}
export interface SurfaceImagePage {
  photometry():{full:number; half:number; night:number; unlit:number; mapNight:number; scan:number[]; uphill:number; reverse:number}
  /** Centre pixels of the gradient image from each source kind, with the image's own byte at that point. */
  probe(kind: SurfaceImageKind, points: [number, number][]): Promise<SurfaceImageProbe[]>
  /** Pixels of a block around the centre at lon/lat, with the library material or a naive texture2D control. */
  block(name: 'seam' | 'pole', lon: number, lat: number, radius: number, naive?: boolean): number[][]
  /** Upload calls and live textures while rendering `frames` frames. */
  uploads(frames: number): SurfaceImageUploads
  /** Sets (gradient), replaces (seam image), clears and re-sets, with the live texture count after each. */
  lifecycle(): {set: number; replaced: number; cleared: number; reset: number; disposed: number}
  /** Loses and restores the context, then renders: centre pixel before and after and uploads after restore. */
  contextLoss(lon: number, lat: number): Promise<{before: number[]; after: number[]; uploads: SurfaceImageUploads}>
}
declare global {interface Window {surfaceImage: SurfaceImagePage}}
