import type {SurfaceOcclusion} from '../../src/three/PlanetObject'
declare global {interface Window {
  planet028Points: () => {occlusion: SurfaceOcclusion; drawn: boolean; offset: number; covered: boolean}[]
  planet028Sea: () => {land: number[][]; sea: Record<'off' | 'on' | 'default', number[][]>}
}}
export {}
