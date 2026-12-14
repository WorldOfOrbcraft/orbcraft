import {expect, test} from 'bun:test'
import {compiler} from '../../src/native/compute'
import binary from '../../src/native/rasterBinary'
import {inspect, prepare, render} from '../../src/production'
import {visitFaces} from '../../src/production/topology'

interface RasterContract extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  light(): number
  light_len(): number
  star(seed: number, x: number, y: number, width: number): number
}
const wasm = compiler<RasterContract>(binary)()

// The WebGL2 shader constants of src/production/gpu.ts. Once the GPU line lands
// src/production/light.ts, replace this literal with an import of that table.
const expected = [
  -.68, .44, .586, .13, 1.03, 85, 149, 218, .13, .87, 3, -.382, .247, .89, 60, 90, 1.5,
  3, 7, 17, 10, 32, 64, 18, 6500000, 35,
]

test('CPU lighting and sky constants equal the WebGL2 contract', () => {
  const table = [...new Float64Array(wasm.memory.buffer, wasm.light(), wasm.light_len())]
  expect(table).toEqual(expected)
})

/** The GLSL sky hash with 32-bit unsigned arithmetic, written independently of the Rust port. */
function glslStar(seed: number, x: number, y: number, width: number) {
  let h = (seed ^ (x + Math.imul(y, width))) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

test('the CPU star field uses the WebGL2 integer hash for the same seed', () => {
  for (const seed of [0, 38, 4294967295]) for (const [x, y, w] of [[0,0,32],[17,3,1920],[1919,1079,1920],[4095,4095,4096]])
    expect(wasm.star(seed, x, y, w) >>> 0).toBe(glslStar(seed, x, y, w))
  // Every background pixel matches the shader formula; at most 1/255 from float rounding in the halo.
  const width = 160, height = 120, seed = 7
  const scene = prepare({width, height, segments: 24, fill: .05, seed})
  const frame = render(scene)
  const radius = Math.min(width, height)*.05/2
  let stars = 0, worst = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x-width/2)/radius, v = (y-height/2)/radius
    if (u*u+v*v < 2.25) continue
    const h = glslStar(seed, x, y, width), star = h < 6500000 ? 35+(h & 127) : 0
    if (star) stars++
    const glow = Math.fround(1/(1+18*Math.abs(u*u+v*v-1)))
    const rgb = [3+star+glow*10, 7+star+glow*32, 17+star+glow*64]
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(frame[4*(y*width+x)+c]-Math.round(rgb[c])))
  }
  expect(stars).toBeGreaterThan(0)
  expect(worst).toBeLessThanOrEqual(1)
})

test('Rust connect emits exactly the visitFaces index order', () => {
  for (const segments of [12, 14, 48, 96, 256, 768]) {
    const scene = prepare({segments, width: 32, height: 32})
    const faces: number[] = []
    visitFaces(segments, (a, b, c) => faces.push(a, b, c))
    expect(scene.mesh.indices.length).toBe(faces.length)
    let mismatch = -1
    for (let i = 0; i < faces.length && mismatch < 0; i++) if (scene.mesh.indices[i] !== faces[i]) mismatch = i
    expect(mismatch).toBe(-1)
    expect(inspect(scene).topology).toBe('canonical')
  }
})

test('each production concept is defined in one module only', async () => {
  const {readdirSync, readFileSync} = await import('node:fs')
  const files = [...readdirSync('src/production').map(f => 'src/production/'+f), 'native/compute/raster.rs', 'native/compute/production.rs']
  const owners: [RegExp, string[]][] = [
    [/\bfunction frameCount\b/, ['src/production/timeline.ts']],
    [/\bfunction (turntableShot|pathShot)\b/, ['src/production/timeline.ts']],
    [/\b(const|let) palettes\b/, ['src/production/plugins.ts']],
    [/\bfunction paint\b/, ['src/production/plugins.ts']],
    [/0x46546c67/, ['src/production/models.ts', 'src/production/gltf.ts']], // GLB magic: writer and reader
    [/0xedb88320/, ['src/production/containers.ts']],
    [/1664525/, []], // the old per-pixel LCG sky
  ]
  for (const [pattern, allowed] of owners) for (const file of files) {
    if (!/\.(ts|rs)$/.test(file)) continue
    if (pattern.test(readFileSync(file, 'utf8'))) expect([file, allowed.includes(file)]).toEqual([file, true])
  }
})
