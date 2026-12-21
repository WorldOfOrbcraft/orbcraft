import {coreProjectionIds} from '../core/projectionIds'
import {canonicalJson} from './canonical'
import {paperSizes} from './paper'
import {recipe, type Recipe} from './recipe'

/**
 * The run recipe (`orbcraft-run/1`): one JSON document that the library (`runProduction`), the CLI
 * (`orbcraft-agent run`) and MCP (`orbcraft_run`) all accept. A base scene, optional variants or a parameter sweep,
 * shared map features, an optional simulation snapshot, and the outputs to produce for every variant.
 * Validation is pure and platform neutral; rendering lives in `run.ts`.
 */
export const runFormats = ['png', 'gif', 'apng', 'frames', 'mp4', 'webm', 'poster', 'tiles', 'map-svg', 'map-pdf', 'gltf', 'glb', 'snapshot'] as const
export type RunFormat = typeof runFormats[number]

export interface RunOutput {
  format: RunFormat
  /** File or folder name inside the variant folder. Default: the format. */
  id?: string
  [option: string]: unknown
}
export interface RunVariant {id: string; patch: Record<string, unknown>}
export interface RunRecipe {
  format: 'orbcraft-run/1'
  name?: string
  /** Planet recipe fields; omitted in an agent session means the current scene. */
  scene?: Record<string, unknown>
  variants?: readonly RunVariant[]
  /** Cartesian product of field values, last key fastest; variant ids are `v0`, `v1`, … */
  sweep?: Readonly<Record<string, readonly unknown[]>>
  map?: {points?: unknown[]; lines?: unknown[]; title?: string}
  snapshot?: Record<string, unknown>
  outputs: readonly RunOutput[]
}

/** Options each output format accepts, with their checks. Unknown options are errors, never ignored. */
const projection = (v: unknown) => typeof v === 'string' && (coreProjectionIds as readonly string[]).includes(v)
const num = (min: number, max: number, int = false) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v))
const bool = (v: unknown) => typeof v === 'boolean'
const oneOf = (...values: unknown[]) => (v: unknown) => values.includes(v)
const paper = (v: unknown) => typeof v === 'string' && Object.hasOwn(paperSizes, v)
const colour = (v: unknown) => v === 'srgb' || v === 'print-safe'
const hex = (v: unknown) => typeof v === 'string' && (/^#[0-9a-f]{6}$/i.test(v) || v === 'transparent')
const text = (v: unknown) => typeof v === 'string' && v.length <= 200
const fontName = (v: unknown) => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(v)
const page = {paper, widthMm: num(10, 5000), heightMm: num(10, 5000), landscape: bool}
const view = {projection, longitude: num(-180, 180), latitude: num(-90, 90), zoom: num(-4, 14)}
const shade = {relief: num(0, 4), reliefExaggeration: num(0, 10000), colour}
export const runOptions: Readonly<Record<RunFormat, Readonly<Record<string, (v: unknown) => boolean>>>> = {
  png: {}, gif: {}, apng: {},
  frames: {ffmpeg: oneOf('auto', 'never', 'require'), container: oneOf('mp4', 'webm'), threads: num(1, 16, true)},
  mp4: {threads: num(1, 16, true), encoder: oneOf('libx264', 'h264_nvenc', 'auto')},
  webm: {threads: num(1, 16, true)},
  poster: {...page, ...view, ...shade, dpi: num(36, 2400), bleedMm: num(0, 50), margin: num(0, .49), background: hex},
  tiles: {...page, ...view, ...shade, dpi: num(36, 2400), bleedMm: num(0, 50), margin: num(0, .49), background: hex, tile: num(256, 16384, true), overlap: num(0, 4096, true)},
  'map-svg': {...page, ...view, colour, marginMm: num(0, 200), reliefDpi: (v: unknown) => v === false || num(36, 1200)(v), graticule: (v: unknown) => v === false || num(.5, 90)(v),
    coastline: bool, fontSize: num(2, 72), title: text},
  'map-pdf': {...page, ...view, colour, marginMm: num(0, 200), reliefDpi: (v: unknown) => v === false || num(36, 1200)(v), graticule: (v: unknown) => v === false || num(.5, 90)(v),
    coastline: bool, fontSize: num(2, 72), title: text, font: fontName, halos: bool},
  gltf: {mode: oneOf('mesh', 'texture')},
  glb: {},
  snapshot: {unitM: num(1e-6, 1e15), origin: (v: unknown) => typeof v === 'string' && v.length <= 128, up: oneOf('y', 'z'), detail: num(0, 4, true)},
}
/** File extension of each output; folders for sequences and tiles. */
export const runFiles: Readonly<Record<RunFormat, string>> = {png: '.png', gif: '.gif', apng: '.apng', frames: '/', mp4: '.mp4', webm: '.webm', poster: '.png', tiles: '/',
  'map-svg': '.svg', 'map-pdf': '.pdf', gltf: '.glb', glb: '.glb', snapshot: '.glb'}

const name = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const device = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
export const isRunName = (v: unknown): v is string => typeof v === 'string' && name.test(v) && !device.test(v)

export class RecipeError extends Error {}
const fail = (message: string): never => { throw new RecipeError(message) }
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Validate the document shape and expand variants. Scene fields are validated per variant by `resolveVariants`. */
export function validateRunRecipe(input: unknown): RunRecipe {
  if (!plain(input)) fail('Expected a run recipe object')
  const r = input as Record<string, unknown>
  for (const key of Object.keys(r)) if (!['format', 'name', 'scene', 'variants', 'sweep', 'map', 'snapshot', 'outputs'].includes(key)) fail('Unknown recipe field ' + key)
  if (r.format !== 'orbcraft-run/1') fail('format must be orbcraft-run/1')
  if (r.name !== undefined && !isRunName(r.name)) fail('name must be 1 to 64 letters, digits, hyphens or underscores')
  if (r.scene !== undefined && !plain(r.scene)) fail('scene must be an object')
  if (r.variants !== undefined && r.sweep !== undefined) fail('Use variants or sweep, not both')
  if (r.variants !== undefined) {
    if (!Array.isArray(r.variants) || !r.variants.length || r.variants.length > 256) fail('variants must list 1 to 256 entries')
    const ids = new Set<string>()
    for (const v of r.variants as unknown[]) {
      if (!plain(v) || !isRunName(v.id) || !plain(v.patch) || Object.keys(v).some(k => k !== 'id' && k !== 'patch')) fail('Each variant needs an id and a patch')
      const id = (v as RunVariant).id.toLowerCase()
      if (ids.has(id)) fail('Variant ids must be unique: ' + id)
      ids.add(id)
    }
  }
  if (r.sweep !== undefined) {
    if (!plain(r.sweep) || !Object.keys(r.sweep).length) fail('sweep must map fields to value lists')
    let total = 1
    for (const values of Object.values(r.sweep as Record<string, unknown>)) {
      if (!Array.isArray(values) || !values.length) fail('Each sweep field needs values')
      total *= (values as unknown[]).length
    }
    if (total > 256) fail('A sweep makes at most 256 variants')
  }
  if (r.map !== undefined && (!plain(r.map) || Object.keys(r.map).some(k => !['points', 'lines', 'title'].includes(k)))) fail('map takes points, lines and title')
  if (r.snapshot !== undefined && !plain(r.snapshot)) fail('snapshot must be an object')
  if (!Array.isArray(r.outputs) || !r.outputs.length || r.outputs.length > 32) fail('outputs must list 1 to 32 entries')
  const ids = new Set<string>()
  for (const [i, o] of (r.outputs as unknown[]).entries()) {
    if (!plain(o) || !(runFormats as readonly unknown[]).includes(o.format)) fail(`outputs[${i}].format must be one of ${runFormats.join(', ')}`)
    const out = o as RunOutput, allowed = runOptions[out.format]
    const id = out.id ?? out.format
    if (!isRunName(id)) fail(`outputs[${i}].id must be a safe name`)
    if (ids.has(id.toLowerCase())) fail('Output ids must be unique: ' + id)
    ids.add(id.toLowerCase())
    for (const [key, value] of Object.entries(out)) {
      if (key === 'format' || key === 'id') continue
      if (!Object.hasOwn(allowed, key)) fail(`${out.format} does not take ${key}`)
      if (!allowed[key](value)) fail(`Invalid ${out.format} ${key}`)
    }
    if (out.format === 'snapshot' && !r.snapshot) fail('snapshot output needs a snapshot')
    if ((out.format === 'poster' || out.format === 'tiles') && out.paper === undefined && (out.widthMm === undefined || out.heightMm === undefined))
      fail(out.format + ' needs paper or widthMm and heightMm')
  }
  return input as unknown as RunRecipe
}

export interface ResolvedVariant {id: string; scene: Record<string, unknown>; recipe: Recipe}

/**
 * Variant scenes merged over the base: a patch replaces top-level fields, null removes one. `normalize` turns a scene
 * into a recipe (the agent's planet validator, or `recipe`).
 */
export function resolveVariants(run: RunRecipe, base: Record<string, unknown>,
  normalize: (scene: Record<string, unknown>) => {scene: Record<string, unknown>; recipe: Recipe} = scene => ({scene, recipe: recipe(scene as Partial<Recipe>)})): ResolvedVariant[] {
  const patches: RunVariant[] = run.variants ? [...run.variants] : run.sweep ? sweepVariants(run.sweep) : [{id: 'main', patch: {}}]
  return patches.map(({id, patch}) => {
    const merged: Record<string, unknown> = {...base}
    if (Object.hasOwn(patch,'profile') && (patch.profile??'offline')!==(base.profile??'offline')) {
      for (const field of ['width','height','segments']) if (!Object.hasOwn(patch,field)) delete merged[field]
    }
    for (const [key, value] of Object.entries(patch)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') fail('Invalid patch field ' + key)
      if (value === null) delete merged[key]
      else merged[key] = value
    }
    try {
      const {scene, recipe} = normalize(merged)
      return {id, scene, recipe}
    } catch (error) {
      return fail(`Variant ${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

function sweepVariants(sweep: Readonly<Record<string, readonly unknown[]>>): RunVariant[] {
  const keys = Object.keys(sweep), total = keys.reduce((n, k) => n*sweep[k].length, 1)
  return Array.from({length: total}, (_, index) => {
    const patch: Record<string, unknown> = {}
    let rest = index
    for (let k = keys.length - 1; k >= 0; k--) {
      const values = sweep[keys[k]]
      patch[keys[k]] = values[rest % values.length]
      rest = Math.floor(rest/values.length)
    }
    return {id: 'v' + index, patch}
  })
}

/** Canonical JSON of the parts of a recipe that decide outputs (name excluded). */
export function recipeKey(run: RunRecipe, base: Record<string, unknown>) {
  const {name: _name, ...rest} = run
  return canonicalJson({...rest, scene: base})
}
