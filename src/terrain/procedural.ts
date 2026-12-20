import type {ElevationGrid} from '../core/elevationGrid'
import {unregisterEntry} from '../core/registration'

export interface TerrainRecipe {seed: number; width: number; height: number; amplitudeM: number; oceanBiasM: number; frequency: number}
/** Periodic spherical value field, deterministic and continuous at the seam.
 * Illustrative, not measured terrain. Registered as the 'sine-product' generator. */
export function generateTerrain(recipe: TerrainRecipe): ElevationGrid {
  const {width, height, seed, amplitudeM, frequency, oceanBiasM} = recipe, values = new Float32Array(width * height)
  const phase = seed * 1.61803398875
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = (x / (width - 1) * 2 - 1) * Math.PI, lat = (.5 - y / (height - 1)) * Math.PI
    const u = Math.cos(lat) * Math.cos(lon), v = Math.cos(lat) * Math.sin(lon), w = Math.sin(lat)
    let value = 0, weight = .6
    for (let octave = 0; octave < 5; octave++) {const f = frequency * 2 ** octave; value += weight * Math.sin(f * u + phase) * Math.cos(f * v - phase * .7) * Math.cos(f * w + .3); weight *= .5}
    values[y * width + x] = value * amplitudeM - oceanBiasM
  }
  return {width, height, values, bounds: [-180, -90, 180, 90]}
}

/** A procedural terrain source. Built in: 'sine-product'. The production value
 * noise lives in its own entry (`orbcraft/terrain/value-noise`, 32 kB of WASM):
 * `registerTerrainGenerator(valueNoiseGenerator)` adds it as 'value-noise'. `illustrative` is always true for the built-ins:
 * generated fields are neither measured data nor authored settings. */
export interface TerrainGenerator<R = never> {id: string; illustrative: boolean; generate(recipe: R): ElevationGrid}
const sineProduct: TerrainGenerator<any> = {id: 'sine-product', illustrative: true, generate: generateTerrain}
const generators = /* @__PURE__ */ new Map<string, TerrainGenerator<any>>([['sine-product', sineProduct]])
/** Add or replace a generator; third parties register without changing the library. */
export function registerTerrainGenerator<R>(generator: TerrainGenerator<R>): TerrainGenerator<R> {
  if (!generator.id) throw Error('A terrain generator needs an id')
  generators.set(generator.id, generator)
  return generator
}
/**
 * Takes a registered generator out again (0.48): the built-in 'sine-product', if this id replaced it, comes back; the
 * built-in itself stays. True when a registration was taken out.
 */
export function unregisterTerrainGenerator(id: string): boolean {
  return unregisterEntry(generators, id, id === sineProduct.id ? sineProduct : undefined)
}
export function terrainGenerator<R = unknown>(id: string): TerrainGenerator<R> {
  const generator = generators.get(id)
  if (!generator) throw Error(`Unknown terrain generator: ${id}`)
  return generator
}
export function terrainGeneratorIds(): string[] {return [...generators.keys()]}
