// Wave-field factories of the planet-force simulation: one place that picks the realtime (Float32 state, optional
// native kernel) or the offline (Float64 state, TypeScript only, no Float32 cast of u, v, w or wt) implementation.
// Both return the same interface, so planetForces.ts and its helpers do not branch on the precision.
import {createFluidLayer, type FluidLayer, type FluidSettings} from './fluid'
import {createSeismicField, type SeismicField} from './seismic'
import type {ForceGrid} from './grid'
import type {KernelBackend} from '../../native/compute'
import {createPreciseFluidLayer} from '../shallowWaterPrecise'
import {createPreciseSeismicField} from '../seismicPrecise'

/** 'realtime': Float32 u, v, w, wt and the native kernels where available (the default). 'offline': Float64 throughout. */
export type WavePrecision = 'realtime' | 'offline'

export function checkWavePrecision(precision: unknown): WavePrecision {
  if (precision === undefined) return 'realtime'
  if (precision !== 'realtime' && precision !== 'offline') throw RangeError('precision must be realtime or offline')
  return precision
}

/** `backend` applies to the realtime layer only: the offline layer never calls the native kernel (which narrows u and v). */
export function createWaveFluid(g: ForceGrid, settings: FluidSettings, precision?: WavePrecision): FluidLayer<Float32Array | Float64Array> {
  if (checkWavePrecision(precision) === 'offline') {const {backend: _backend, ...rest} = settings; return createPreciseFluidLayer(g, rest)}
  return createFluidLayer(g, settings)
}

export function createWaveSeismic(g: ForceGrid, speedMs: number, q: number, precision?: WavePrecision, backend?: KernelBackend): SeismicField<Float32Array | Float64Array> {
  return checkWavePrecision(precision) === 'offline' ? createPreciseSeismicField(g, speedMs, q) : createSeismicField(g, speedMs, q, backend)
}
