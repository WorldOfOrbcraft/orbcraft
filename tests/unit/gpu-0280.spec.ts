import {describe, expect, test} from 'bun:test'
import {coalescePixelRects, createGpuMapLayers, type GpuMapLayer, type GpuMapLayersOptions} from '../../src/gpu/index.ts'
import {inverse as equirectangular} from '../../src/gpu/by-id/equirectangular.ts'

// src/gpu/layers.ts against a WebGL 2 stand-in that records what it is asked to do and counts the objects alive. This
// holds the *behaviour* (what is drawn, uploaded, bound and deleted, and when); that the pixels are right on a GPU is
// gpu-0280-browser.spec.ts, and what it costs is tools/perf/gpu-0280.ts. A stand-in proves nothing about a driver.

type Upload = {x: number; y: number; width: number; height: number; row: number; skipX: number; skipY: number; source: boolean}
function mockContext(attributes: {preserve?: boolean; failCompile?: boolean; maxUnits?: number} = {}) {
  const live = {textures: new Set<object>(), programs: new Set<object>(), shaders: new Set<object>()}
  const log = {draws: 0, useProgram: 0, storage: [] as string[], uploads: [] as Upload[], uniform: {} as Record<string, number>, sources: [] as string[], blend: [] as string[], deletes: 0}
  const pack = {row: 0, skipX: 0, skipY: 0}
  let lost = false
  const gl = {
    MAX_TEXTURE_SIZE: 1, MAX_TEXTURE_IMAGE_UNITS: 2, NEAREST: 9728, LINEAR: 9729, VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
    TEXTURE0: 33984, TEXTURE_2D: 3553, RGBA8: 32856, RGBA: 6408, UNSIGNED_BYTE: 5121, TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
    CLAMP_TO_EDGE: 33071, UNPACK_ROW_LENGTH: 3314, UNPACK_SKIP_PIXELS: 3316, UNPACK_SKIP_ROWS: 3315, BLEND: 3042, ONE: 1, ONE_MINUS_SRC_ALPHA: 771, COLOR_BUFFER_BIT: 16384, TRIANGLES: 4,
    getParameter: (p: number) => p === 1 ? 4096 : attributes.maxUnits ?? 16,
    getContextAttributes: () => ({preserveDrawingBuffer: attributes.preserve ?? true}),
    isContextLost: () => lost,
    createShader: () => {const s = {}; live.shaders.add(s); return s},
    shaderSource: (_s: object, text: string) => {log.sources.push(text)},
    compileShader() {},
    getShaderParameter: () => !attributes.failCompile,
    getShaderInfoLog: () => 'ERROR: 0:1: stand-in refuses',
    deleteShader: (s: object) => {live.shaders.delete(s)},
    createProgram: () => {const p = {}; live.programs.add(p); return p},
    attachShader() {}, detachShader() {}, linkProgram() {},
    getProgramParameter: () => true, getProgramInfoLog: () => '',
    deleteProgram: (p: object) => {live.programs.delete(p); log.deletes++},
    getUniformLocation: (_p: object, name: string) => ({name}),
    useProgram: () => {log.useProgram++},
    uniform1i() {},
    uniform1fv: (l: {name: string}) => {log.uniform[l.name] = (log.uniform[l.name] ?? 0) + 1},
    uniform2fv: (l: {name: string}) => {log.uniform[l.name] = (log.uniform[l.name] ?? 0) + 1},
    uniform3fv: (l: {name: string}) => {log.uniform[l.name] = (log.uniform[l.name] ?? 0) + 1},
    uniform4fv: (l: {name: string}) => {log.uniform[l.name] = (log.uniform[l.name] ?? 0) + 1},
    uniformMatrix3fv: (l: {name: string}) => {log.uniform[l.name] = (log.uniform[l.name] ?? 0) + 1},
    createTexture: () => {const t = {}; live.textures.add(t); return t},
    deleteTexture: (t: object) => {live.textures.delete(t); log.deletes++},
    activeTexture() {}, bindTexture() {}, bindBuffer() {},
    texStorage2D: (_t: number, _l: number, _f: number, w: number, h: number) => {log.storage.push(`${w}x${h}`)},
    texParameteri() {},
    pixelStorei: (name: number, value: number) => {if (name === 3314) pack.row = value; else if (name === 3316) pack.skipX = value; else if (name === 3315) pack.skipY = value},
    texSubImage2D(...args: unknown[]) {
      if (args.length === 7) log.uploads.push({x: 0, y: 0, width: 0, height: 0, row: pack.row, skipX: pack.skipX, skipY: pack.skipY, source: true})
      else log.uploads.push({x: args[2] as number, y: args[3] as number, width: args[4] as number, height: args[5] as number, row: pack.row, skipX: pack.skipX, skipY: pack.skipY, source: false})
    },
    viewport() {}, enable: (cap: number) => {log.blend.push('on' + cap)}, disable: () => {log.blend.push('off')}, blendFunc() {}, clearColor() {}, clear() {},
    drawArrays: () => {log.draws++},
  }
  const listeners = new Map<string, Set<(event: Event) => void>>()
  const canvas = {
    width: 200, height: 100,
    getContext: (kind: string, attrs: {preserveDrawingBuffer?: boolean}) => {if (kind === 'webgl2') {attributes.preserve ??= attrs.preserveDrawingBuffer; return gl} return null},
    addEventListener: (type: string, handler: (event: Event) => void) => {(listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(handler)},
    removeEventListener: (type: string, handler: (event: Event) => void) => {listeners.get(type)?.delete(handler)},
  }
  const fire = (type: string) => {for (const h of [...(listeners.get(type) ?? [])]) h({preventDefault() {}} as Event)}
  return {
    canvas: canvas as unknown as HTMLCanvasElement, gl, live, log, listeners,
    lose() {lost = true; live.textures.clear(); live.programs.clear(); live.shaders.clear(); fire('webglcontextlost')},
    restore() {lost = false; fire('webglcontextrestored')},
  }
}

const raster = (width: number, height: number, fill = 0) => ({width, height, data: new Uint8Array(width * height * 4).fill(fill)})
const layer = (id: string, source: GpuMapLayer['raster'], extra: Partial<GpuMapLayer> = {}): GpuMapLayer => ({id, raster: source, bounds: [-180, -90, 180, 90], ...extra})
const camera = {longitude: 0, latitude: 0, zoom: 2}, viewport = {width: 100, height: 50}
function open(options: GpuMapLayersOptions = {}, attributes: Parameters<typeof mockContext>[0] = {}) {
  const mock = mockContext(attributes), layers = createGpuMapLayers(mock.canvas, equirectangular, options)!
  return {...mock, layers}
}

describe('batching: the inverse runs once per pass, not once per layer', () => {
  test('ten layers are two passes of eight and two; one layer per pass is ten', () => {
    const batched = open(), single = open({batchSize: 1})
    const rasters = Array.from({length: 10}, (_, i) => raster(8, 4, i))
    for (const {layers} of [batched, single]) layers.setLayers(rasters.map((r, i) => layer('l' + i, r, {opacity: .5})))
    expect(batched.layers.render(camera, viewport)).toBe(true)
    expect(single.layers.render(camera, viewport)).toBe(true)
    expect(batched.log.draws).toBe(2)
    expect(single.log.draws).toBe(10)
    // Programs for 8 and 2 layers (1, 2, 4, 8 are the sizes): two builds against one.
    expect(batched.layers.stats.programBuilds).toBe(2)
    expect(single.layers.stats.programBuilds).toBe(1)
    // Each fragment shader holds the projection's inverse once, however many layers sample after it.
    const fragments = batched.log.sources.filter(text => text.includes('uniform sampler2D'))
    expect(fragments).toHaveLength(2)
    for (const text of fragments) expect(text.split('bool orbcraftInverseRaw').length).toBe(2)
    expect(fragments[0].match(/uniform sampler2D/g)).toHaveLength(8)
    expect(fragments[1].match(/uniform sampler2D/g)).toHaveLength(2)
    // The first pass replaces the buffer, later ones blend over it.
    expect(batched.log.blend).toEqual(['off', 'on' + 3042])
  })
  test('a count that was seen compiles nothing new, and invisible or transparent layers cost no pass', () => {
    const {layers, log} = open()
    const a = raster(4, 4), b = raster(4, 4, 1), c = raster(4, 4, 2)
    layers.setLayers([layer('a', a), layer('b', b), layer('c', c)])
    layers.render(camera, viewport)
    expect(layers.stats.programBuilds).toBe(1)
    layers.setLayers([layer('a', a), layer('b', b, {visible: false}), layer('c', c, {opacity: 0})])
    layers.render(camera, viewport)
    layers.setLayers([layer('a', a), layer('b', b), layer('c', c, {opacity: .2}), layer('d', raster(4, 4, 3))])
    layers.render(camera, viewport)
    // 3 layers → the 4-slot program; 1 → the 1-slot program; 4 → the 4-slot one again.
    expect(layers.stats.programBuilds).toBe(2)
    expect(log.draws).toBe(3)
    // The textures of a, b and c are made by the first frame (all three drawn), d's by the third; the second makes none.
    expect(layers.stats.textureAllocations).toBe(4)
  })
})

describe('uploads', () => {
  test('the same raster in new layer objects is the same texture; a replaced raster of the same size reuses the storage', () => {
    const {layers, log, live} = open()
    const a = raster(16, 8)
    layers.setLayers([layer('a', a)])
    layers.render(camera, viewport)
    for (let i = 0; i < 20; i++) {layers.setLayers([layer('a', a)]); layers.render({...camera, longitude: i}, viewport)}
    expect(layers.stats.uploads).toBe(1)
    expect(layers.stats.uploadedBytes).toBe(16 * 8 * 4)
    expect(log.storage).toEqual(['16x8'])
    // A new array of the same size: one more upload, no new storage and no texture left over.
    layers.setLayers([layer('a', raster(16, 8, 9))])
    layers.render(camera, viewport)
    expect(layers.stats.uploads).toBe(2)
    expect(layers.stats.textureReuses).toBe(1)
    expect(log.storage).toEqual(['16x8'])
    expect(live.textures.size).toBe(1)
  })
  test('two layers on one raster share a texture; a size change allocates and frees', () => {
    const {layers, log, live} = open({batchSize: 8})
    const shared = raster(8, 8)
    layers.setLayers([layer('west', shared, {bounds: [-180, -90, 0, 90]}), layer('east', shared, {bounds: [0, -90, 180, 90]})])
    layers.render(camera, viewport)
    expect(layers.stats.uploads).toBe(1)
    expect(log.storage).toEqual(['8x8'])
    layers.setLayers([layer('west', raster(32, 16))])
    layers.render(camera, viewport)
    expect(log.storage).toEqual(['8x8', '32x16'])
    // The 8×8 texture is deleted at the end of the frame that no longer needs it.
    expect(live.textures.size).toBe(1)
  })
  test('invalidate sends the rectangle alone, coalesced, with the row stride of the raster', () => {
    const {layers, log} = open()
    const big = raster(64, 32)
    layers.setLayers([layer('big', big)])
    layers.render(camera, viewport)
    log.uploads.length = 0
    layers.resetStats()
    layers.invalidate('big', {x: 8, y: 4, width: 8, height: 4})
    layers.invalidate('big', {x: 10, y: 5, width: 8, height: 4})
    layers.invalidate('big', {x: 100, y: 100, width: 4, height: 4}) // outside: dropped
    expect(layers.render(camera, viewport)).toBe(true)
    expect(log.uploads).toEqual([{x: 8, y: 4, width: 10, height: 5, row: 64, skipX: 8, skipY: 4, source: false}])
    expect(layers.stats.uploadedBytes).toBe(10 * 5 * 4)
    // A whole-raster upload leaves the unpack state to its defaults.
    layers.invalidate('big')
    layers.render(camera, viewport)
    expect(log.uploads.at(-1)).toEqual({x: 0, y: 0, width: 64, height: 32, row: 0, skipX: 0, skipY: 0, source: false})
  })
  test('a hidden layer is not uploaded and does not wake an idle frame; shown, it sends what changed meanwhile', () => {
    const {layers, log} = open()
    const a = raster(16, 16), b = raster(16, 16)
    layers.setLayers([layer('a', a), layer('b', b, {visible: false})])
    layers.render(camera, viewport)
    layers.invalidate('b', {x: 0, y: 0, width: 4, height: 4})
    expect(layers.render(camera, viewport)).toBe(false)
    expect(layers.stats.uploads).toBe(1)
    layers.setLayers([layer('a', a), layer('b', b)])
    layers.render(camera, viewport)
    expect(log.uploads).toHaveLength(2)
    expect(log.uploads[1]).toMatchObject({width: 16, height: 16}) // first sight of b: all of it
  })
  test('an image source uploads whole, also for a rectangle; a revision sends the pixels again', () => {
    const {layers, log} = open()
    const image = {width: 32, height: 16} as unknown as ImageBitmap, pixels = raster(4, 4)
    layers.setLayers([layer('image', image), layer('pixels', pixels)])
    layers.render(camera, viewport)
    layers.invalidate('image', {x: 1, y: 1, width: 2, height: 2})
    layers.render(camera, viewport)
    expect(log.uploads.filter(u => u.source)).toHaveLength(2)
    layers.setLayers([layer('image', image), layer('pixels', pixels, {revision: 1})])
    layers.render(camera, viewport)
    expect(log.uploads).toHaveLength(4)
  })
  test('rectangles: merged near each other, kept apart when far, capped, one whole when most of the raster', () => {
    const r = (x: number, y: number, width: number, height: number) => ({x, y, width, height})
    expect(coalescePixelRects([r(0, 0, 10, 10), r(10, 0, 10, 10)], 1000, 1000)).toEqual([r(0, 0, 20, 10)])
    expect(coalescePixelRects([r(0, 0, 10, 10), r(500, 500, 10, 10)], 1000, 1000)).toEqual([r(0, 0, 10, 10), r(500, 500, 10, 10)])
    expect(coalescePixelRects([r(-5, -5, 10, 10), r(990, 990, 30, 30)], 1000, 1000)).toEqual([r(0, 0, 5, 5), r(990, 990, 10, 10)])
    expect(coalescePixelRects(Array.from({length: 12}, (_, i) => r(i * 80, i * 80, 4, 4)), 1000, 1000, 3).length).toBe(3)
    expect(coalescePixelRects([r(0, 0, 100, 60), r(0, 60, 100, 41)], 100, 100)).toEqual([r(0, 0, 100, 100)])
    expect(coalescePixelRects([r(5, 5, 0, 9)], 100, 100)).toEqual([])
  })
})

describe('frames and state', () => {
  test('an unchanged frame draws nothing; a camera, viewport, layer or invalidate change draws', () => {
    const {layers, log} = open()
    const a = raster(8, 8)
    layers.setLayers([layer('a', a)])
    expect(layers.render(camera, viewport)).toBe(true)
    for (let i = 0; i < 5; i++) expect(layers.render({...camera}, {...viewport})).toBe(false)
    layers.setLayers([layer('a', a)]) // nothing differs
    expect(layers.render(camera, viewport)).toBe(false)
    expect(layers.stats).toMatchObject({frames: 1, skipped: 6, draws: 1})
    expect(layers.render({...camera, zoom: 3}, viewport)).toBe(true)
    expect(layers.render({...camera, zoom: 3}, {width: 90, height: 50})).toBe(true)
    layers.setLayers([layer('a', a, {opacity: .5})])
    expect(layers.render({...camera, zoom: 3}, {width: 90, height: 50})).toBe(true)
    layers.invalidate('a', {x: 0, y: 0, width: 1, height: 1})
    expect(layers.render({...camera, zoom: 3}, {width: 90, height: 50})).toBe(true)
    expect(layers.render({...camera, zoom: 3}, {width: 90, height: 50}, {force: true})).toBe(true)
    expect(log.draws).toBe(6)
  })
  test('without a preserved buffer every call draws, since the browser clears a buffer once it has shown it', () => {
    const {layers} = open({preserveDrawingBuffer: false})
    layers.setLayers([layer('a', raster(4, 4))])
    expect(layers.render(camera, viewport)).toBe(true)
    expect(layers.render(camera, viewport)).toBe(true)
    expect(layers.stats.skipped).toBe(0)
  })
  test('program, textures and uniforms are set only where they differ', () => {
    const {layers, log} = open()
    layers.setLayers([layer('a', raster(8, 8)), layer('b', raster(8, 8, 1))])
    layers.render(camera, viewport)
    const first = {...layers.stats}, uniforms = {...log.uniform}, programs = log.useProgram
    // Only the zoom changes: `screen` (its scale) is set again; `rotation`, `origin`, `view`, `box` and `alpha` are not.
    layers.render({...camera, zoom: 3}, viewport)
    expect(log.uniform.screen).toBe(uniforms.screen + 1)
    expect(log.uniform.rotation).toBe(uniforms.rotation)
    expect(log.uniform.origin).toBe(uniforms.origin)
    expect(log.uniform.view).toBe(uniforms.view)
    expect(log.uniform.box).toBe(uniforms.box)
    expect(log.uniform.alpha).toBe(uniforms.alpha)
    expect(layers.stats.uniformCalls - first.uniformCalls).toBe(1)
    expect(layers.stats.uniformSkips - first.uniformSkips).toBe(5)
    expect(layers.stats.textureBinds).toBe(first.textureBinds)
    expect(log.useProgram).toBe(programs)
  })
  test('the pixel ratio is the canvas over the viewport, and the shader reads the canvas height for y', () => {
    const {layers, canvas, gl} = open()
    const seen: number[][] = []
    const original = gl.uniform3fv
    gl.uniform3fv = ((l: {name: string}, value: Float32Array) => {if (l.name === 'view') seen.push([...value]); original(l)}) as typeof gl.uniform3fv
    layers.setLayers([layer('a', raster(4, 4))])
    layers.render(camera, viewport)
    canvas.width = 100; canvas.height = 50
    layers.render(camera, viewport)
    canvas.height = 80
    layers.render(camera, viewport)
    expect(seen).toEqual([[100, .5, .5], [50, 1, 1], [80, 1, .625]])
  })
})

describe('losing the context, failing, disposing', () => {
  test('a lost context drops everything without deleting; the restored one is rebuilt from the rasters held', () => {
    let restored = 0
    const {layers, live, log, lose, restore, listeners} = open({onRestored: () => {restored++}})
    const a = raster(16, 8), b = raster(8, 8)
    layers.setLayers([layer('a', a), layer('b', b)])
    layers.render(camera, viewport)
    expect([live.textures.size, live.programs.size]).toEqual([2, 1])
    lose()
    expect(layers.status).toBe('lost')
    expect(layers.render(camera, viewport)).toBe(false)
    expect(log.deletes).toBe(0)
    layers.setLayers([layer('a', a), layer('b', b), layer('c', raster(4, 4))]) // still accepted
    restore()
    expect(restored).toBe(1)
    expect(layers.status).toBe('ready')
    log.uploads.length = 0
    expect(layers.render(camera, viewport)).toBe(true)
    expect(log.uploads.map(u => `${u.width}x${u.height}`).sort()).toEqual(['16x8', '4x4', '8x8'])
    expect(log.uploads.every(u => u.x === 0 && u.y === 0)).toBe(true)
    expect(layers.stats.programBuilds).toBe(2)
    expect(live.textures.size).toBe(3 + 1) // three rasters and the blank slot
    layers.dispose()
    expect([live.textures.size, live.programs.size, live.shaders.size]).toEqual([0, 0, 0])
    expect([...listeners.values()].every(set => set.size === 0)).toBe(true)
  })
  test('dispose deletes every texture, program and listener, once, and the layers are inert after it', () => {
    const {layers, live, listeners, log} = open()
    layers.setLayers([layer('a', raster(8, 8)), layer('b', raster(4, 4)), layer('c', raster(8, 8), {visible: false})])
    layers.render(camera, viewport)
    layers.dispose()
    expect([live.textures.size, live.programs.size, live.shaders.size]).toEqual([0, 0, 0])
    expect([...listeners.values()].every(set => set.size === 0)).toBe(true)
    const deletes = log.deletes
    layers.dispose()
    expect(log.deletes).toBe(deletes)
    expect(layers.status).toBe('disposed')
    expect(layers.render(camera, viewport)).toBe(false)
    layers.setLayers([layer('a', raster(8, 8))])
    layers.invalidate('a')
    expect(log.draws).toBe(1)
  })
  test('no WebGL 2 context: undefined, with the reason', () => {
    const reasons: string[] = []
    const canvas = {getContext: () => null, addEventListener() {}, removeEventListener() {}} as unknown as HTMLCanvasElement
    expect(createGpuMapLayers(canvas, equirectangular, {onFallback: reason => reasons.push(reason)})).toBeUndefined()
    expect(reasons).toEqual(['no-webgl2'])
  })
  test('a shader that does not compile fails once, frees what it had made, and renders nothing after', () => {
    const reasons: [string, string | undefined][] = []
    const {layers, live, listeners} = open({onFallback: (reason, detail) => reasons.push([reason, detail])}, {failCompile: true})
    layers.setLayers([layer('a', raster(8, 8))])
    expect(layers.render(camera, viewport)).toBe(false)
    expect(layers.status).toBe('failed')
    expect(reasons).toEqual([['gpu-error', 'ERROR: 0:1: stand-in refuses']])
    expect(layers.render(camera, viewport)).toBe(false)
    expect(reasons).toHaveLength(1)
    expect([live.textures.size, live.programs.size, live.shaders.size]).toEqual([0, 0, 0])
    layers.dispose()
    expect([...listeners.values()].every(set => set.size === 0)).toBe(true)
  })
  test('the batch size follows the texture units the GPU has', () => {
    const {layers, log} = open({}, {maxUnits: 4})
    layers.setLayers(Array.from({length: 6}, (_, i) => layer('l' + i, raster(4, 4, i))))
    layers.render(camera, viewport)
    expect(log.draws).toBe(2)
  })
})

describe('what is refused', () => {
  const {layers} = open()
  test.each([
    ['two layers with one id', [layer('a', raster(4, 4)), layer('a', raster(4, 4))], /Two layers are called "a"/],
    ['bounds that are not west < east', [layer('a', raster(4, 4), {bounds: [10, -90, 10, 90]})], /bounds/],
    ['more than the world wide', [layer('a', raster(4, 4), {bounds: [-180, -90, 181, 90]})], /bounds/],
    ['a latitude beyond the poles', [layer('a', raster(4, 4), {bounds: [-180, -91, 180, 90]})], /bounds/],
    ['pixels missing', [layer('a', {width: 4, height: 4, data: new Uint8Array(10)})], /bytes/],
    ['a raster beyond the texture size', [layer('a', {width: 5000, height: 1, data: new Uint8Array(20000)})], /texture is 1/],
  ] as const)('%s', (_name, specs, message) => {
    expect(() => layers.setLayers(specs)).toThrow(message)
  })
  test('a refused call leaves the layers as they were', () => {
    const {layers, log} = open()
    layers.setLayers([layer('a', raster(4, 4))])
    expect(() => layers.setLayers([layer('a', raster(4, 4)), layer('a', raster(4, 4))])).toThrow()
    layers.render(camera, viewport)
    expect(log.draws).toBe(1)
    expect(layers.stats.uploads).toBe(1)
  })
})

test('construction during context loss defers GPU limits and reacquires buffer retention', () => {
  const mock = mockContext()
  mock.lose()
  let restored = 0
  const layers = createGpuMapLayers(mock.canvas, equirectangular, {onRestored: () => {restored++}})!
  expect(layers.status).toBe('lost')
  layers.setLayers([layer('a', raster(4096, 1))])
  expect(layers.render(camera, viewport)).toBe(false)
  mock.restore()
  expect(restored).toBe(1)
  expect(layers.render(camera, viewport)).toBe(true)
  expect(layers.render(camera, viewport)).toBe(false)
  expect(layers.stats.skipped).toBe(1)
  layers.dispose()
})

test('invalid dimensions and non-integral batching cannot reach GL', () => {
  const {canvas} = mockContext()
  expect(() => createGpuMapLayers(canvas, equirectangular, {batchSize: NaN})).toThrow(/batchSize/)
  const layers = createGpuMapLayers(canvas, equirectangular)!
  expect(() => layers.setLayers([layer('bad', raster(4.5, 2))])).toThrow(/texture/)
  expect(() => layers.setLayers([layer('bad', raster(4, 2), {opacity: NaN})])).toThrow(/opacity/)
  layers.dispose()
})
