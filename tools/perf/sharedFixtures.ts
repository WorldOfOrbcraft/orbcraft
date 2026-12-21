import {mulberry32} from '../../src/core/random'
import type {RegionLayer} from '../../src/content/types'
import type {OrbitalBody} from '../../src/simulation/collisions'

export function mesh(n: number, seed: number): RegionLayer {
  const random = mulberry32(seed), pts: [number, number][][] = []
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      pts[i].push([i * 10 + (edge ? 0 : (random() - 0.5) * 6), j * 10 + (edge ? 0 : (random() - 0.5) * 6)])
    }
  }
  const edge = (a: [number, number], b: [number, number]) => {
    const out: [number, number][] = [], r = mulberry32(Math.round(a[0] * 7 + a[1] * 13 + b[0] * 17 + b[1] * 19))
    for (let t = 1; t < 24; t++) out.push([a[0] + (b[0] - a[0]) * t / 24 + (r() - 0.5) * 0.3, a[1] + (b[1] - a[1]) * t / 24 + (r() - 0.5) * 0.3])
    return out
  }
  const side = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? edge(a, b) : edge(b, a).reverse()
  const regions = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const c = [pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1]], ring: [number, number][] = []
    for (let k = 0; k < 4; k++) ring.push(c[k], ...side(c[k], c[(k + 1) % 4]))
    ring.push(c[0])
    regions.push({id: `c${i}_${j}`, name: {en: `C${i}.${j}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {id: 'mesh', title: {en: 'Mesh'}, frame: 'plane', claims: [], regions} as unknown as RegionLayer
}

function placeBodies(count: number, seed: number, width: number, height: number, scale: number, depth: number, planar: boolean): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  // A cell covers two maximum radii plus clearance, even for small scale.
  const cell = 184 * scale + 2, stride = Math.ceil(width / cell) + 3
  const grid = new Map<number, OrbitalBody[]>()
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (40 + 52 * random()) * scale, x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    const z = depth ? random() * depth : 0
    const key = Math.floor(y / cell) * stride + Math.floor(x / cell)
    let clash = false
    for (let dy = -1; dy <= 1 && !clash; dy++) for (let dx = -1; dx <= 1 && !clash; dx++) {
      const bucket = grid.get(key + dy * stride + dx)
      if (!bucket) continue
      for (const b of bucket) {
        const distance = planar ? Math.hypot(b.x - x, b.y - y) : Math.hypot(b.x - x, b.y - y, (b.z ?? 0) - z)
        if (distance < b.radius + radius + 2) {clash = true; break}
      }
    }
    if (clash) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    const body: OrbitalBody = {id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius}
    if (depth) {body.z = z; body.vz = speed * Math.sin(3 * angle) / 3}
    const bucket = grid.get(key)
    if (bucket) bucket.push(body)
    else grid.set(key, [body])
    out.push(body)
  }
  return out
}

export function scene(count: number, seed: number, width: number, height: number, scale: number, depth = 0) {
  return placeBodies(count, seed, width, height, scale, depth, false)
}

export function planarScene(count: number, seed: number, width = 1600, height = 900, scale = 1) {
  return placeBodies(count, seed, width, height, scale, 0, true)
}

export const labelRegions = () => Array.from({length: 400}, (_, i) => {
  const cx = (i % 20) * 50 + 25, cy = Math.floor(i / 20) * 50 + 25
  const ring = Array.from({length: 80}, (_, k) => {const a = 2 * Math.PI * k / 80, r = 20 + 4 * Math.sin(5 * a + i); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]})
  ring.push(ring[0])
  return {id: String(i), text: `Region ${i}`, geometry: {type: 'Polygon' as const, coordinates: [ring.reverse()]}}
})

export const surface = () => {
  const ctx = new Proxy({}, {get: (_t, key) => key === 'getTransform' ? () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})
    : key === 'createImageData' ? (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)})
    : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({addColorStop() {}})
    : key === 'globalAlpha' ? 1 : () => {}, set: () => true})
  return {width: 1, height: 1, getContext: () => ctx} as unknown as OffscreenCanvas
}

export const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

export function rasterFixture() {
  const grid = {width: 1024, height: 512, bounds: [-180, -90, 180, 90] as [number, number, number, number],
    values: Float32Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)}
  const layers = [
    {id: 'scalar', kind: 'scalar' as const, grid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#4292c6', '#f7fbff', '#fdae6b', '#7f2704'], opacity: .6},
    {id: 'classes', kind: 'classes' as const, grid: {...grid, values: grid.values.map(v => Math.abs(Math.round(v / 1000)) % 4)}, colors: {0: '#334455', 1: '#88aa66', 2: '#ccbb88', 3: '#ffffff'}, opacity: .3},
    {id: 'imagery', kind: 'imagery' as const, grid: {width: 512, height: 256, bounds: [-180, -90, 180, 90] as [number, number, number, number], rgba: Uint8Array.from({length: 512 * 256 * 4}, (_, i) => (i * 37) & 255)}, opacity: .5},
  ]
  return {grid,layers}
}

export function timeAgainstBaseline(c: {
  name: string; size: string; runs: Record<string, () => unknown>; equal: (a: unknown, b: unknown) => boolean
}, names: readonly string[], rounds: number) {
  const reference = c.runs['0.40']()
  for (const name of names) if (!c.equal(c.runs[name](), reference)) throw Error(`${c.name} ${c.size}: ${name} differs from 0.40`)
  const times: Record<string, number[]> = Object.fromEntries(names.map(n => [n, []]))
  for (let round = 0; round < rounds; round++) for (const name of round % 2 ? [...names].reverse() : names) {
    const t = performance.now()
    c.runs[name]()
    times[name].push(performance.now() - t)
  }
  return times
}
