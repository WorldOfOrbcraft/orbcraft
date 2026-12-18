// WebGL2 binding of ForceFrame fields to the disc force-field overlay (docs/disc-field.md).
// Material response follows the resolved surface state. Display gains are independent of the solver.
//
// The binding keeps one pair of textures per ForceFrame object (RGBA16F heightDelta/wave/heat/shake and
// RG16F speed/shoreline, or RGBA16F with transported coordinates), plus an RGBA16F water plane (foam, fluid, surface
// slope) on water worlds. It uploads them only when a revision moved, caches uniform locations and last values per program,
// and releases planets it has not bound for `releaseAfter` binds or beyond `maxEntries`.
import type {ForceFrame} from '../../simulation/forceFrames'
import {createForcePack, forcePackActive, updateForcePack, type ForcePack} from './forcePack'
import {FORCE_MATERIAL_CODES} from './forceShader'
import {fieldThermal} from './fieldThermal'
import {discUnits} from './textureUnits'
import {checkLogFieldScale, type LogFieldScale} from '../../overlays/fieldScale'

export {forceFieldShader, FORCE_FIELD_STORMS, FORCE_MATERIAL_CODES} from './forceShader'
export {createForcePack, forceTextureSize, updateForcePack, type ForcePack} from './forcePack'

export type ForceMaterial = 'ocean' | 'rock' | 'ice' | 'magma' | 'gas' | 'star'

export interface ForceFieldOptions {
  /** First texture unit; the binding uses this unit and the next. Default 3 (units 0 to 2 hold stroke bakes). */
  unit?: number
  /** Texture unit of the water plane on water worlds. Default 9. The static coverage mask is a separate sampler on 10. */
  surfaceUnit?: number
  /** Widest texture in columns; larger grids are reduced by nearest-cell sampling. Default 1024 (mobile-safe). */
  maxWidth?: number
  /** Planets kept on the GPU at once; the least recently bound is released first. Default 4. */
  maxEntries?: number
  /** Binds after which an unused planet's textures are released. Default 240. */
  releaseAfter?: number
}

export interface ForceFieldStats {
  entries: number
  textures: number
  packs: number
  uploads: number
  uniformWrites: number
}

export interface ForceFieldBinding {
  /**
   * Binds `forces` for the next draw with `program`, which must be the current program and must contain
   * `forceFieldShader`. Changes only the texture bindings of units `unit`, `unit + 1` and, on water worlds,
   * `surfaceUnit`, and the program's
   * `ocField*` uniforms. Restores the active texture unit and unpack state. Returns false when
   * textures cannot be created, the program lacks field inputs, or the context is unavailable. `shake`, when given,
   * shades ground motion on a logarithmic scale (`SHAKE_LOG_SCALE`, docs/render-0290.md §3) instead of the linear gain.
   */
  bind(program: WebGLProgram, forces: ForceFrame, mode: ForceMaterial, seconds: number, shake?: LogFieldScale): boolean
  /** Disable the last field on the current program. A program with no bound field already has a zero clock. */
  disable(program: WebGLProgram): void
  /** Releases one planet's textures now (it is re-uploaded if bound again). */
  release(forces: ForceFrame): void
  dispose(): void
  readonly stats: Readonly<ForceFieldStats>
}

interface Entry {
  id: number
  pack: ForcePack
  a: WebGLTexture
  b: WebGLTexture
  c: WebGLTexture | null
  used: number
  version: number
  on: boolean
}

const uniformNames = ['ocFieldA', 'ocFieldB', 'ocFieldC', 'ocFieldClock', 'ocFieldMetric', 'ocFieldThermal', 'ocFieldMode', 'ocFieldShake'] as const
type UniformName = typeof uniformNames[number]

interface ProgramState {
  generation: number
  loc: Record<UniformName, WebGLUniformLocation | null>
  entry: number
  version: number
  mode: number
  clock: Float32Array
  shake: Float32Array
}

export function createForceFieldBinding(gl: WebGL2RenderingContext, options: ForceFieldOptions = {}): ForceFieldBinding {
  const maxUnits = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number
  const unit = Math.max(0, Math.min(Math.floor(options.unit ?? discUnits.field), maxUnits - 2))
  const surfaceUnit = Math.max(0, Math.min(Math.floor(options.surfaceUnit ?? discUnits.waterPlane), maxUnits - 1))
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  const maxWidth = Math.max(4, Math.min(options.maxWidth ?? 1024, maxTexture))
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 4))
  const releaseAfter = Math.max(1, Math.floor(options.releaseAfter ?? 240))
  const entries = new Map<ForceFrame, Entry>()
  let programs = new WeakMap<WebGLProgram, ProgramState>()
  let tick = 0, nextId = 1, generation = 0, disposed = false
  const stats: ForceFieldStats = {entries: 0, textures: 0, packs: 0, uploads: 0, uniformWrites: 0}

  function makeTexture(format: number, width: number, height: number) {
    const texture = gl.createTexture()
    if (!texture) return
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    // Repeat in longitude so filtering joins the antimeridian; clamp in latitude at the poles.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    stats.textures++
    return texture
  }

  function drop(forces: ForceFrame, entry: Entry) {
    gl.deleteTexture(entry.a)
    gl.deleteTexture(entry.b)
    stats.textures -= 2
    if (entry.c) {gl.deleteTexture(entry.c); stats.textures--}
    entries.delete(forces)
    stats.entries = entries.size
  }

  function sweep() {
    for (const [forces, entry] of entries) if (tick - entry.used > releaseAfter) drop(forces, entry)
    while (entries.size > maxEntries) {
      let oldest: [ForceFrame, Entry] | undefined
      for (const pair of entries) if (!oldest || pair[1].used < oldest[1].used) oldest = pair
      drop(oldest![0], oldest![1])
    }
  }

  // Unpack state the uploads depend on, set only where it differs and put back afterwards.
  const unpackKeys = [gl.UNPACK_ALIGNMENT, gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_FLIP_Y_WEBGL] as const
  const unpackWanted = [4, 0, 0, 0, false] as const

  function upload(entry: Entry, a: boolean, b: boolean, c: boolean) {
    const saved: unknown[] = unpackKeys.map(key => gl.getParameter(key))
    const buffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) as WebGLBuffer | null
    if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
    unpackKeys.forEach((key, i) => {if (saved[i] !== unpackWanted[i]) gl.pixelStorei(key, unpackWanted[i] as number)})
    const {width, height} = entry.pack
    if (a) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, entry.pack.a)
      stats.uploads++
    }
    if (b) {
      gl.activeTexture(gl.TEXTURE0 + unit + 1)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, entry.pack.windChannels === 4 ? gl.RGBA : gl.RG, gl.FLOAT, entry.pack.b)
      stats.uploads++
    }
    if (c && entry.c) {
      gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, entry.pack.c)
      stats.uploads++
    }
    unpackKeys.forEach((key, i) => {if (saved[i] !== unpackWanted[i]) gl.pixelStorei(key, saved[i] as number)})
    if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer)
  }

  function entryFor(forces: ForceFrame) {
    let entry = entries.get(forces)
    if (entry) return entry
    const pack = createForcePack(forces, maxWidth, false)
    gl.activeTexture(gl.TEXTURE0 + unit)
    const a = makeTexture(gl.RGBA16F, pack.width, pack.height)
    gl.activeTexture(gl.TEXTURE0 + unit + 1)
    const b = makeTexture(pack.windChannels === 4 ? gl.RGBA16F : gl.RG16F, pack.width, pack.height)
    let c: WebGLTexture | undefined | null = null
    if (pack.c.length) {
      gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
      c = makeTexture(gl.RGBA16F, pack.width, pack.height)
    }
    if (!a || !b || c === undefined) {
      for (const t of [a, b, c]) if (t) {gl.deleteTexture(t); stats.textures--}
      return
    }
    entry = {id: nextId++, pack, a, b, c, used: tick, version: 0, on: false}
    entries.set(forces, entry)
    stats.entries = entries.size
    return entry
  }

  function programState(program: WebGLProgram) {
    let state = programs.get(program)
    if (state && state.generation === generation) return state
    const loc = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(program, name)])) as ProgramState['loc']
    if (loc.ocFieldA) gl.uniform1i(loc.ocFieldA, unit)
    if (loc.ocFieldB) gl.uniform1i(loc.ocFieldB, unit + 1)
    if (loc.ocFieldC) gl.uniform1i(loc.ocFieldC, surfaceUnit)
    state = {generation, loc, entry: 0, version: -1, mode: -1, clock: new Float32Array([NaN, NaN, NaN, NaN]), shake: new Float32Array(2)}
    programs.set(program, state)
    return state
  }

  function setClock(state: ProgramState, x: number, y: number, z: number, w: number) {
    const c = state.clock
    if (c[0] === Math.fround(x) && c[1] === y && c[2] === Math.fround(z) && c[3] === Math.fround(w)) return
    c[0] = x; c[1] = y; c[2] = z; c[3] = w
    gl.uniform4f(state.loc.ocFieldClock, x, y, z, w)
    stats.uniformWrites++
  }

  return {
    bind(program, forces, mode, _seconds, shake) {
      if (shake) checkLogFieldScale(shake)
      if (disposed || gl.isContextLost()) return false
      tick++
      const state = programState(program)
      if (!state.loc.ocFieldA && !state.loc.ocFieldB && !state.loc.ocFieldClock) {sweep(); return false}
      const restore = gl.getParameter(gl.ACTIVE_TEXTURE) as number
      const entry = entryFor(forces)
      if (!entry) {
        gl.activeTexture(restore)
        setClock(state, 0, 0, 1, 1)
        return false
      }
      entry.used = tick
      const before = entry.pack.packs
      const change = updateForcePack(entry.pack, forces)
      stats.packs += entry.pack.packs - before
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, entry.a)
      gl.activeTexture(gl.TEXTURE0 + unit + 1)
      gl.bindTexture(gl.TEXTURE_2D, entry.b)
      if (entry.c) {
        gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
        gl.bindTexture(gl.TEXTURE_2D, entry.c)
      }
      if (change.a || change.b || change.c) upload(entry, change.a, change.b, change.c)
      gl.activeTexture(restore)
      if (change.uniforms) {entry.version++; entry.on = forcePackActive(entry.pack)}

      const {loc} = state
      const code = FORCE_MATERIAL_CODES[mode] ?? 1
      const modeChanged = state.mode !== code
      if (modeChanged) {gl.uniform1i(loc.ocFieldMode, code); state.mode = code; stats.uniformWrites++}
      if (modeChanged || state.entry !== entry.id || state.version !== entry.version) {
        const p = entry.pack.peak
        // RG textures sample a synthetic alpha of one, so never read zw unless the pack has inverse flow.
        // The wave peak doubles as the water-plane switch: without a plane (or without waves) there is nothing to draw.
        gl.uniform4f(loc.ocFieldMetric, p[0], entry.c ? p[1] : 0, p[4], entry.pack.transported ? 1 : 0)
        // Heat is an excess over the simulated material's surface temperature. Emission is the radiance above what
        // the displayed material already shows. A lava world's thin crust exposes melt (heat = 1) where excavated.
        const {surface, scale, reference, melt} = fieldThermal(forces, mode)
        if (loc.ocFieldThermal) gl.uniform4f(loc.ocFieldThermal, surface, scale, reference, melt)
        state.entry = entry.id
        state.version = entry.version
        stats.uniformWrites++
      }
      setClock(state, 1 / forces.radiusM, entry.on ? 1 : 0, 1 / entry.pack.width, 1 / entry.pack.height)
      const floor = shake?.floor ?? 0, decades = shake?.decades ?? 0
      if (loc.ocFieldShake && (state.shake[0] !== Math.fround(floor) || state.shake[1] !== Math.fround(decades))) {
        state.shake[0] = floor; state.shake[1] = decades
        gl.uniform2f(loc.ocFieldShake, floor, decades)
        stats.uniformWrites++
      }
      sweep()
      return true
    },
    disable(program) {
      const state = programs.get(program)
      if (state && state.clock[1] && !disposed && !gl.isContextLost()) setClock(state, 0, 0, 1, 1)
    },
    release(forces) {
      const entry = entries.get(forces)
      if (entry) drop(forces, entry)
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const [forces, entry] of [...entries]) drop(forces, entry)
      generation++
      programs = new WeakMap()
    },
    get stats() {return {...stats}},
  }
}
