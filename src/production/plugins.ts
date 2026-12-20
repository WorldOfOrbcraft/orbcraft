import type {Recipe, Shot} from './recipe'
import type {Production} from './scene'
import type {createRenderer} from './render'
import {cameraOf, frameCount, pathShot, rigFrameShot, turntableShot} from './timeline'

export {cameraOf, frameCount}

/**
 * One registry for every production extension point. A plugin is a plain object with a `kind`
 * and an `id`; hosts register their own without changing the library. Built-in entries live in
 * the read-only {@link builtinPlugins}; `createRegistry()` returns a writable copy.
 */

/** Data class of a terrain source, kept apart as AGENTS.md requires. */
export type DataClass = 'scientific' | 'authored' | 'illustrative'

/** Elevation in metres above the datum for east-positive longitude and north-positive latitude in degrees. */
export type Sampler = (longitude: number, latitude: number) => number | null

export interface SourcePlugin {
  kind: 'source'
  id: string
  data: DataClass
  /** Return a sampler for one recipe. Null coverage marks missing samples. */
  sampler(recipe: Recipe): Sampler
}
export interface MaterialPlugin {
  kind: 'material'
  id: string
  /** Pack sRGB as 0xRRGGBB. Height is metres relative to sea level. */
  color(height: number, longitude: number, latitude: number): number
  /** PBR roughness for texture bakes, 0..1; defaults to 0.84 on land and 0.18 under the sea. */
  roughness?(height: number): number
}
export interface CameraPlugin {
  kind: 'camera'
  id: string
  /** Frame is an integer in [0, count). Longitudes may be unwrapped. */
  shot(recipe: Recipe, frame: number, count: number): Shot
}
export interface CheckIssue { check: string; message: string }
export interface CheckPlugin {
  kind: 'check'
  id: string
  /** Return human-readable problems; an empty list passes. */
  check(scene: Production): readonly string[]
}
export interface PresetPlugin {
  kind: 'preset'
  id: string
  settings: Partial<Recipe>
}
export interface ExportContext {
  scene: Production
  renderer: ReturnType<typeof createRenderer>
  /** Absolute destination selected by the producer. */
  path: string
}
export interface Exporter {
  filename: string
  write: (context: ExportContext) => void | Record<string,unknown> | Promise<void | Record<string,unknown>>
}
export interface ExporterPlugin extends Exporter {
  kind: 'exporter'
  id: string
}

export type ProductionPlugin = SourcePlugin | MaterialPlugin | CameraPlugin | CheckPlugin | PresetPlugin | ExporterPlugin
export type PluginKind = ProductionPlugin['kind']
export type PluginOf<K extends PluginKind> = Extract<ProductionPlugin, {kind: K}>

const kinds: readonly PluginKind[] = ['source','material','camera','check','preset','exporter']
const idPattern = /^[a-z][a-z0-9_-]{0,63}$/

export class ProductionRegistry {
  readonly #items = new Map<string,ProductionPlugin>()
  #frozen = false
  constructor(plugins: Iterable<ProductionPlugin> = []) {for (const p of plugins) this.register(p)}
  /** Duplicate ids of the same kind are rejected unless `replace` is set. */
  register(plugin: ProductionPlugin, replace = false) {
    if (this.#frozen) throw Error('The built-in production registry is read-only; use createRegistry()')
    if (!plugin || !kinds.includes(plugin.kind) || typeof plugin.id !== 'string' || !idPattern.test(plugin.id))
      throw Error('Invalid production plugin: '+String(plugin?.id))
    const key = plugin.kind+':'+plugin.id
    if (!replace && this.#items.has(key)) throw Error('Duplicate production plugin: '+key)
    this.#items.set(key,plugin)
    return this
  }
  get<K extends PluginKind>(kind: K, id: string) {return this.#items.get(kind+':'+id) as PluginOf<K> | undefined}
  require<K extends PluginKind>(kind: K, id: string) {
    const plugin = this.get(kind,id)
    if (!plugin) throw Error('Unknown '+kind+': '+id)
    return plugin
  }
  has(kind: PluginKind, id: string) {return this.#items.has(kind+':'+id)}
  list<K extends PluginKind>(kind: K) {return [...this.#items.values()].filter((p): p is PluginOf<K> => p.kind === kind)}
  /** A writable copy that keeps every registered plugin. */
  fork() {return new ProductionRegistry(this.#items.values())}
  freeze() {this.#frozen = true; return this}
}

/** Built-in palettes. Stops are metres relative to sea level. */
export const palettes = {
  archipelago: [0x071c42, 0x075580, 0x38b0b3, 0xecd79b, 0x72a77e, 0x315f55, 0x997c63, 0xe8eff3],
  basalt: [0x180e22, 0x7e2224, 0xff782c, 0xffc35c, 0x873a2b, 0x48282d, 0x74534b, 0xc7b2a0],
  ice: [0x0b1646, 0x20539f, 0x74cbef, 0xc0fafa, 0x7bb6da, 0x607dba, 0xbac9f1, 0xffffff],
} as const
export const paletteStops = [-5000,-1200,-1,0,320,1450,2450,4000] as const
export type BuiltinPalette = keyof typeof palettes

/** Write three sRGB bytes for a built-in palette. Hot path: no allocation. */
export function paint(out: Uint8Array, i: number, name: BuiltinPalette, elevation: number) {
  const palette = palettes[name], stops = paletteStops
  let k = 1
  while (k < stops.length - 1 && elevation > stops[k]) k++
  const t = Math.max(0, Math.min(1, (elevation - stops[k-1]) / (stops[k] - stops[k-1])))
  for (let c = 0; c < 3; c++) {
    const shift = 16 - 8*c
    const a = (palette[k-1] >> shift) & 255, b = (palette[k] >> shift) & 255
    // Keep constant channels exact before conversion to an unsigned byte.
    out[i+c] = a + (b - a) * t
  }
}
const scratch = new Uint8Array(3)
function paletteMaterial(id: BuiltinPalette): MaterialPlugin {
  return {kind:'material', id, color(height) {
    paint(scratch,0,id,height)
    return scratch[0] << 16 | scratch[1] << 8 | scratch[2]
  }}
}
export function isBuiltinPalette(id: string): id is BuiltinPalette {return Object.hasOwn(palettes,id)}

const turntable: CameraPlugin = {kind:'camera', id:'turntable', shot: turntableShot}
const keyframes: CameraPlugin = {kind:'camera', id:'path', shot: pathShot}
const rig: CameraPlugin = {kind:'camera', id:'rig', shot: rigFrameShot}

/** The Rust value-noise generator. Prepare runs it inside the kernel instead of calling a sampler. */
export const valueNoise: SourcePlugin = {kind:'source', id:'value-noise', data:'illustrative', sampler() {
  throw Error('value-noise runs inside the production kernel')
}}

// 0.48: made by a call marked pure, so that a bundle that never reads the built-ins (an import of `recipe` or a
// camera shot) leaves the registry and the palette materials out.
function makeBuiltins(): ProductionRegistry {
  return new ProductionRegistry([
    ...(Object.keys(palettes) as BuiltinPalette[]).map(paletteMaterial),
    turntable, keyframes, rig, valueNoise,
    {kind:'preset', id:'thumbnail', settings:{width:512, height:512, segments:192, seconds:2, fps:24}},
    {kind:'preset', id:'hd-orbit', settings:{width:1920, height:1080, segments:384, seconds:8, fps:30}},
    {kind:'preset', id:'uhd-orbit', settings:{width:3840, height:2160, segments:768, seconds:12, fps:30}},
  ]).freeze()
}
export const builtinPlugins: ProductionRegistry = /* @__PURE__ */ makeBuiltins()

/** A writable registry seeded with the built-ins (or empty). */
export function createRegistry(plugins: Iterable<ProductionPlugin> = [], builtins = true) {
  const registry = builtins ? builtinPlugins.fork() : new ProductionRegistry()
  for (const p of plugins) registry.register(p)
  return registry
}

/** Merge a registered preset under explicit settings. */
export function withPreset(registry: ProductionRegistry, id: string | undefined, settings: Partial<Recipe> = {}): Partial<Recipe> {
  return id === undefined ? settings : {...registry.require('preset',id).settings, ...settings}
}
