#!/usr/bin/env bun
// CPU cost of the impact overlay (docs/impact-overlay.md) with a no-op 2D context: planning one impact, and one
// frame of 1, 4, 12 live impacts and of a 40-hit burst (capacity 12, budgets engaged). It measures the JavaScript
// side only (particle maths, batching, style strings); rasterisation is measured in Chromium by
// .local/impact-overlay/bench.mjs.
//
//   bun tools/perf/impact-overlay.ts [--rounds N]
//
// Figures are medians in milliseconds. `ops` counts stroke/fill calls of the frame and `glows` gradient fills,
// so equal counts mean equal drawing work.
import {median as medianOf} from '../../src/perf/stats'
import {createImpactOverlay, type ImpactVisual} from '../../src/simulation/impactOverlay'
import {planImpact} from '../../src/simulation/impactArt/plan'

const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 7
const median = (xs: number[]) => medianOf(xs)!
let ops = 0, glows = 0
const noop = () => {}
const gradient = {addColorStop: noop}
const ctx = new Proxy({canvas: {width: 1920, height: 1080}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1}),
  createRadialGradient: () => { glows++; return gradient }, stroke: () => { ops++ }, fill: () => { ops++ }, fillRect: () => { ops++ }} as Record<string, unknown>,
{get: (t, k: string) => k in t ? t[k] : noop, set: () => true}) as unknown as CanvasRenderingContext2D

const kinds = ['merge', 'shatter', 'bounce'] as const
const mats = ['rock', 'ice', 'ocean world', 'gas giant', 'star', 'lava']
const hit = (i: number): ImpactVisual => ({x: 200 + (i * 97) % 1500, y: 150 + (i * 61) % 800, vx: Math.cos(i), vy: Math.sin(i), radius: 40 + (i * 13) % 50,
  speed: 300 + 40 * i, kind: kinds[i % 3], colorA: '#a88a6a', colorB: '#3a78c0', seed: i + 1, materialA: mats[i % 6], materialB: mats[(i + 2) % 6], intensity: .9})

function time(fn: () => unknown, runs = 40) {
  fn()
  const out: number[] = []
  for (let i = 0; i < runs; i++) { const t = performance.now(); fn(); out.push(performance.now() - t) }
  return median(out)
}
const rows: {name: string, ms: number, ops: number, glows: number}[] = []
rows.push({name: 'plan one impact', ms: median(Array.from({length: rounds}, () => time(() => planImpact(hit(3)), 200))), ops: 0, glows: 0})
for (const [count, age] of [[1, .25], [4, .25], [12, .25], [40, .25], [12, 2]] as const) {
  const overlay = createImpactOverlay()
  for (let i = 0; i < count; i++) overlay.add(hit(i))
  overlay.draw(ctx, age, {x: 0, y: 0, k: 1}, false)
  ops = 0; glows = 0
  overlay.draw(ctx, 0, {x: 0, y: 0, k: 1}, false)
  const frameOps = ops, frameGlows = glows
  rows.push({name: `frame, ${count} added (${overlay.stats.live} live) at ${age} s`, ms: median(Array.from({length: rounds}, () => time(() => overlay.draw(ctx, 0, {x: 0, y: 0, k: 1}, false)))), ops: frameOps, glows: frameGlows})
}
console.log(`impact-overlay: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds`)
for (const r of rows) console.log(`${r.name.padEnd(36)} ${r.ms.toFixed(4).padStart(9)} ms   ops ${String(r.ops).padStart(5)}   glows ${r.glows}`)
