import {AgentFault, fields, record, type AgentData, type AgentOperation, type PreparedScene} from './contracts'
import {agentSpec} from './spec'
import {presetScene} from './presets'

export interface AgentOptions {
  /** All exports create a new child here. Defaults to ./orbcraft-out, resolved only on export. */
  directory?: string
  /** Fonts a run recipe may name for map-pdf labels: name → .ttf/.ttc path, chosen by the host. */
  fonts?: Readonly<Record<string, string>>
}
export type AgentResult = AgentData & {ok: true; rev: number} | {ok: false; rev: number; code: string; message: string}
export interface OrbcraftAgent {
  /** Calls on one instance run in arrival order. An unsuccessful edit leaves the last good scene active. */
  call(operation: AgentOperation, args?: AgentData): Promise<AgentResult>
}
type Snapshot = Pick<PreparedScene, 'kind' | 'scene'>

function invalid(message: string): never { throw new AgentFault('invalid_input', message) }

// structuredClone also accepts cycles, sparse arrays, typed arrays and non-finite numbers.
// Admit only replayable JSON. The deepest supported scene is a map line's coordinate pair.
function isJson(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value !== 'object') return Number.isFinite(value)
  if (depth > 8) return false
  if (Array.isArray(value)) {
    for (const item of value) if (!isJson(item, depth + 1)) return false
    return true
  }
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) &&
    Object.values(value).every(item => isJson(item, depth + 1))
}

async function prepare(kind: unknown, input: AgentData, previous?: PreparedScene): Promise<PreparedScene> {
  switch (kind) {
    case 'gas': return (await import('./gas')).prepareGas(input, previous)
    case 'planet': return (await import('./planet')).preparePlanet(input, previous)
    case 'map': return (await import('./map')).prepareMap(input, previous)
    case 'system': return (await import('./system')).prepareSystem(input)
    case 'hex': return (await import('./hex')).prepareHex(input, previous)
    default: return invalid('kind must be planet, gas, system, map or hex')
  }
}

function edit(active: PreparedScene, patch: AgentData) {
  const scene = {...active.scene}
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') invalid('Invalid patch field ' + key)
    if (value === null) {
      const optional = active.kind === 'planet' && ['source', 'camera', 'path', 'rig', 'turns'].includes(key) ||
        active.kind === 'map' && key === 'zoom'
      if (!optional && !Object.hasOwn(scene, key)) invalid('No field to remove: ' + key)
      delete scene[key]
    } else scene[key] = value
  }
  if (active.kind === 'gas') {
    const switched = scene.preset !== active.scene.preset
    if (switched && !Object.hasOwn(patch, 'params')) delete scene.params
    if (!switched && patch.params) {
      record(patch.params, 'gas params')
      scene.params = {...active.scene.params as AgentData, ...patch.params}
    }
    if (scene.profile !== active.scene.profile && !Object.hasOwn(patch,'textureWidth')) delete scene.textureWidth
  }
  if ((active.kind==='gas' || active.kind==='system' || active.kind==='planet') && scene.profile!==active.scene.profile) {
    for (const key of ['width','height','segments']) if (!Object.hasOwn(patch,key)) delete scene[key]
  }
  if (active.kind === 'planet') {
    if ((scene.path || scene.rig) && !Object.hasOwn(patch, 'turns')) delete scene.turns
    for (const [set, other] of [['path', 'rig'], ['rig', 'path']]) if (Object.hasOwn(patch, set)) {
      if (!Object.hasOwn(patch, 'camera')) delete scene.camera
      if (!Object.hasOwn(patch, other)) delete scene[other]
    }
    // A rig sets the clip length unless the patch names one.
    if (Object.hasOwn(patch, 'rig') && !Object.hasOwn(patch, 'seconds')) delete scene.seconds
  }
  return scene
}

function previewMode(mode: unknown) {
  if (mode === undefined || mode === 'single' || mode === 'quad' || mode === 'storyboard') return mode
  return invalid('preview must be single, quad or storyboard')
}

function changes(a: PreparedScene | undefined, b: PreparedScene) {
  if (!a || a.kind !== b.kind) return undefined
  return [...new Set([...Object.keys(a.scene), ...Object.keys(b.scene)])].filter(k => {
    const previous = a.scene[k], current = b.scene[k]
    return previous !== current && (typeof previous !== 'object' || JSON.stringify(previous) !== JSON.stringify(current))
  })
}

const snapshot = ({kind, scene}: PreparedScene): Snapshot => ({kind, scene})

/** One local session. Checkpoints retain normalized input only, never a chain of prepared meshes. */
export function createOrbcraftAgent({directory = 'orbcraft-out', fonts}: AgentOptions = {}): OrbcraftAgent {
  let active: PreparedScene | undefined, undo: Snapshot | undefined
  // Run state: the last complete run is reused by default, and built mesh and map layers stay in memory.
  let lastRun: string | undefined, runCache: import('../production/run').RunCache | undefined
  let rev = 0, previewRev = 0, exportRev = 0
  let tail: Promise<void> = Promise.resolve()
  const checkpoints = new Map<string, Snapshot>()

  // Only successful responses from one immutable prepared scene. Keep base64 payloads bounded.
  const media=new Map<string,{data:string;mimeType:string}>()
  let chars=0
  async function cachedMedia(key:string,produce:()=>{data:string;mimeType:string}|Promise<{data:string;mimeType:string}>) {
    const hit=media.get(key)
    if (hit) {
      media.delete(key)
      media.set(key,hit)
      return {...hit}
    }
    return remember(key,await produce())
  }
  function remember<T extends {data:string;mimeType:string}>(key:string,value:T):T {
    const limit=4*1024*1024
    if (value.data.length<=limit) {
      while (media.size>=8 || chars+value.data.length>limit) {
        const oldest=media.keys().next().value!
        chars-=media.get(oldest)!.data.length
        media.delete(oldest)
      }
      media.set(key,{...value})
      chars+=value.data.length
    }
    return value
  }
  function activate(state:PreparedScene) {
    media.clear()
    chars=0
    active=state
  }

  function current() {
    if (!active) throw new AgentFault('no_scene', 'Start with eval and a scene')
    return active
  }
  function describe(state: PreparedScene) {
    return {kind: state.kind, summary: structuredClone(state.summary),
      ...(previewRev && previewRev !== rev ? {stalePreview: previewRev} : {}),
      ...(exportRev && exportRev !== rev ? {staleExport: exportRev} : {})}
  }

  async function run(op: AgentOperation, args: AgentData): Promise<AgentData> {
    record(args, op + ' arguments')
    if (args.base !== undefined) {
      if (!Number.isSafeInteger(args.base) || Number(args.base) < 0) invalid('Expected a non-negative integer base')
      if (args.base !== rev) throw new AgentFault('stale_revision', 'Current revision is ' + rev + '. Inspect the scene before editing.')
    }
    if (op === 'inspect') {
      if (args.codecs !== undefined) {
        fields(args,['codecs','base'],op)
        if (args.codecs !== true) invalid('Expected codecs:true')
        const {probeVideoEncoder}=await import('../production/videoCodec')
        const names=['libx264','h264_nvenc','libvpx-vp9'] as const
        const codecs=await Promise.all(names.map(async name=>[name,await probeVideoEncoder(name)]))
        return {codecs:Object.fromEntries(codecs),scope:'FFmpeg test frame, not target resolution'}
      }
      if (args.audio !== undefined) {
        fields(args,['audio','base'],op)
        if (args.audio !== true) invalid('Expected audio:true')
        const state=current()
        if (!state.audio) return invalid('Audio preview requires a system')
        return {...describe(state),audio:await cachedMedia('audio',()=>state.audio!()),data:'sonification'}
      }
      if (args.relativity!==undefined || args.binary!==undefined || args.star!==undefined) {
        const {inspectRelativity}=await import('./relativity')
        return inspectRelativity(args)
      }
      if(args.orbit!==undefined){
        fields(args,['orbit','base'],op)
        record(args.orbit,'orbit')
        fields(args.orbit,['phase','eccentricity','profile'],'orbit')
        const {phase,eccentricity:e,profile='offline'}=args.orbit
        if(typeof phase!=='number'||typeof e!=='number'||!(e>=0&&e<1)||(profile!=='offline'&&profile!=='realtime'))
          return invalid('Expected phase in radians, eccentricity in [0,1) and offline or realtime')
        const solver=await import('../simulation/kepler')
        const orbit=profile==='offline'?solver.solveEccentricAnomalyPrecise(phase,e):{E:solver.eccentricAnomaly(phase,e)}
        return {orbit:{profile,...orbit}}
      }
      if(args.climate!==undefined){
        fields(args,['climate','base'],op)
        return (await import('./climate')).inspectClimate(args.climate)
      }
      fields(args, ['topic', 'at', 'base', 'preview', 'frame'], op)
      const mode = previewMode(args.preview), frame = args.frame
      if (frame !== undefined && (typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0 ||
          args.at !== undefined && active?.kind!=='gas' || mode !== undefined && mode !== 'single' || args.topic !== undefined && args.topic !== 'timeline'))
        invalid('Use a zero-based planet, gas or system frame with a single preview or timeline, or a gas frame with a probe')
      if (mode !== undefined) {
        if (args.topic !== undefined || args.at !== undefined) invalid('Choose a preview, topic or probe')
        const state = current()
        if (frame !== undefined && !state.timeline) invalid('Frames require a planet, gas or system')
        const image = await cachedMedia(mode+':'+(frame??0),()=>state.preview(mode,frame))
        const timeline = mode === 'storyboard' || frame !== undefined ? await state.timeline?.(frame) : undefined
        previewRev = rev
        return {...describe(state), image, ...(timeline && {timeline})}
      }
      if (args.topic !== undefined || (frame !== undefined && args.at === undefined)) {
        const topic = args.topic ?? 'timeline'
        if (args.at !== undefined || typeof topic !== 'string') invalid('Choose one topic or one point')
        if (topic === 'model' || topic === 'timeline') {
          const state = current()
          if (!state.model || !state.timeline) invalid('Model and timeline require a planet, gas or system')
          return {...describe(state), [topic]: topic === 'model' ? await state.model() : await state.timeline(frame)}
        }
        if (topic !== 'scene') return {spec: agentSpec(topic)}
        const state = current()
        return {...describe(state), scene: structuredClone(state.scene)}
      }
      const state = current()
      if (args.at === undefined) return describe(state)
      if (!Array.isArray(args.at) || args.at.length !== 2 || !args.at.every(Number.isFinite)) invalid('at needs a pair of finite numbers')
      return {kind: state.kind, probe: structuredClone(state.probe([args.at[0], args.at[1]],frame))}
    }
    if (op === 'tx') {
      fields(args, ['action', 'tag', 'base'], op)
      const state = current()
      const {action, tag} = args
      let target: Snapshot | undefined
      if (action === 'undo') {
        if (tag !== undefined) invalid('Undo does not take a tag')
        target = undo
        if (!target) throw new AgentFault('no_undo', 'There is no earlier edit to undo')
      } else {
        if (typeof tag !== 'string' || !tag.trim() || tag.length > 64) invalid('Expected a tag of 1 to 64 characters')
        if (action === 'checkpoint') {
          if (checkpoints.size >= 8 && !checkpoints.has(tag)) invalid('Eight checkpoints in use. Reuse an existing tag.')
          checkpoints.set(tag, snapshot(state))
          return {tag, saved: true}
        }
        if (action !== 'restore') invalid('action must be checkpoint, restore or undo')
        target = checkpoints.get(tag)
        if (!target) throw new AgentFault('no_checkpoint', 'Unknown checkpoint ' + tag)
      }
      const next = await prepare(target.kind, target.scene, state)
      undo = action === 'undo' ? undefined : snapshot(state)
      activate(next)
      rev++
      return describe(next)
    }
    if (op === 'export') {
      fields(args, ['name', 'out', 'base', 'options'], op)
      const state = current()
      const output = await (await import('./output')).writeAssets(directory, state, rev, args.name, args.out, args.options)
      exportRev = rev
      return {kind: state.kind, ...output}
    }
    if (op === 'run') {
      fields(args, ['recipe', 'name', 'reuse', 'base'], op)
      record(args.recipe, 'recipe')
      if (args.reuse !== undefined && args.reuse !== false && typeof args.reuse !== 'string') invalid('reuse must be an earlier run name or false')
      const [{runProduction, createRunCache, RunFault}, {planetRecipe}] = await Promise.all([import('../production/run'), import('./planet')])
      runCache ??= createRunCache()
      const base = active?.kind === 'planet' ? active.scene : undefined
      try {
        const manifest = await runProduction(args.recipe, {directory, name: args.name as string | undefined, fonts, cache: runCache, base,
          reuse: args.reuse === false ? undefined : (args.reuse as string | undefined) ?? (lastRun === (args.name ?? (args.recipe as {name?: unknown}).name) ? undefined : lastRun),
          normalize: planetRecipe})
        lastRun = manifest.name
        const {join, resolve} = await import('node:path'), folder = join(resolve(directory), manifest.name)
        return {kind: 'run', folder, manifest: join(folder, 'run.json'), recipeHash: manifest.recipeHash, outputHash: manifest.outputHash,
          totals: manifest.totals, variants: manifest.variants.map(v => ({id: v.id, data: v.data,
            outputs: v.outputs.map(o => ({id: o.id, reused: o.reused, ...o.units && {units: o.units}, files: o.files.length, ms: o.ms}))}))}
      } catch (error) {
        if (error instanceof RunFault) throw new AgentFault(error.code, error.message)
        throw error
      }
    }
    if (op !== 'eval') invalid('Unknown operation ' + op)
    fields(args, ['kind', 'scene', 'preset', 'patch', 'base', 'preview', 'name', 'out', 'options'], op)
    if ((args.scene === undefined && args.preset === undefined) === (args.patch === undefined))
      invalid('Supply a scene or preset to start, or a patch to edit')
    if (args.options !== undefined && args.out === undefined) invalid('Export options require out')
    if ((args.name === undefined) !== (args.out === undefined)) invalid('Use name and out together')
    const mode = previewMode(args.preview)
    let next: PreparedScene
    if (args.patch !== undefined) {
      if (args.kind !== undefined) invalid('A patch keeps the current kind')
      record(args.patch, 'patch')
      const state = current()
      next = await prepare(state.kind, edit(state, args.patch), state)
    } else if (args.preset !== undefined) {
      if (args.kind !== undefined && args.kind !== 'planet') invalid('Presets require a planet')
      const overrides = args.scene === undefined ? {} : args.scene
      record(overrides, 'scene')
      next = await prepare('planet', presetScene(args.preset, overrides), active)
    } else {
      record(args.scene, 'scene')
      next = await prepare(args.kind === undefined ? 'planet' : args.kind, args.scene, active)
    }
    const changed = changes(active, next)
    const image = mode ? await next.preview(mode) : undefined
    const timeline = mode === 'storyboard' ? await next.timeline?.() : undefined
    const output = args.out === undefined ? undefined :
      await (await import('./output')).writeAssets(directory, next, rev + 1, args.name, args.out, args.options)
    // Commit only after all requested checks and side effects have succeeded.
    undo = active && snapshot(active)
    activate(next)
    rev++
    if (image) {
      remember(mode+':0',image)
      previewRev = rev
    }
    if (output) exportRev = rev
    return {...describe(next), ...(changed && {changed}), ...(image && {image}), ...(timeline && {timeline}), ...output}
  }

  return {call(op, args = {}) {
    // Snapshot before queueing so the caller can safely reuse its object.
    let input: AgentData | undefined
    try { if (isJson(args)) input = structuredClone(args) } catch { /* Report uncloneable input at its place in the queue. */ }
    const response = tail.then(async (): Promise<AgentResult> => {
      try {
        if (input === undefined) invalid('Expected JSON arguments')
        const result = await run(op, input)
        return {...result, ok: true, rev}
      } catch (error) {
        return {ok: false, rev, code: error instanceof AgentFault ? error.code : 'execution_failed',
          message: (error instanceof Error ? error.message : String(error)).slice(0, 512)}
      }
    })
    tail = response.then(() => {})
    return response
  }}
}
