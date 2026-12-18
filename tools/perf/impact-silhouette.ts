// rockFieldJob silhouette phases (coverage, distances, skin, cracks, blur) before and after banding: busiest single
// .next(), busiest frame under the painter's work budget (2e5 units, the same advance loop), main-thread total and
// ArrayBuffer peak, on identical inputs. The old job is a copy of the former pixels.ts passed with --base.
//   rtk proxy bun tools/perf/impact-silhouette.ts --base=.local/impact-silhouette/base/pixels.ts [runs]
//   ... --cold          first job in fresh processes (7 each)
// V8: bundle this file and the base copy with `bun build --target=node` into one scratch folder, then
//     rtk proxy node <scratch>/impact-silhouette.mjs --base=<scratch>/base.mjs [runs] [--cold]
// Every case first checks both jobs give bit-identical fields, lit pixels and the same total yielded work.
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {litPixels, rockFieldJob as liveJob, type RockField} from '../../src/simulation/impactRock/pixels'
import {rockLevel, rockLook, rockShape} from '../../src/simulation/impactRock'
import {setImpactRockBackend} from '../../src/native/impactRock'

type Job = typeof liveJob
const args = process.argv.slice(2)
const runs = Number(args.find(a => /^\d+$/.test(a)) ?? 9)
const basePath = args.find(a => a.startsWith('--base='))?.slice(7)
const engine = typeof (globalThis as {Bun?: unknown}).Bun === 'object' ? 'JSC' : 'V8'
const BUDGET = 2e5
const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1]
const lookOf = (kind: string) => rockLook({material: kind, color: '#7a6a5a', accent: '#a09080', shadow: '#302820', atmosphere: .4})
const CASES = [[220, 'rock', 4242, 3], [220, 'lava', 186, 6], [360, 'rock', 4242, 3], [360, 'lava', 186, 6]] as const
const KEYS = ['cov', 'h', 'idx', 'nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'ao', 'gloss', 'heat'] as const

interface Run {total: number, next: number, frame: number, frames: number, units: number, yields: number, F: RockField, steps: number[]}
/** Drives jobs round-robin like the painter: each frame grants BUDGET units; a job runs until the frame is spent. */
function drive(jobs: Generator<number, RockField>[]): Run {
  let total = 0, next = 0, frame = 0, frames = 0, units = 0, yields = 0, F: RockField | undefined
  const steps: number[] = []
  const live = jobs.slice()
  while (live.length) {
    let work = BUDGET, ft = 0
    for (let q = 0; q < live.length && work > 0;) {
      const t = performance.now(), r = live[q].next(), dt = performance.now() - t
      ft += dt; if (dt > next) next = dt; if (jobs.length === 1) steps.push(dt)
      if (r.done) { F = r.value; live.splice(q, 1); continue }
      work -= r.value; units += r.value; yields++
    }
    total += ft; frames++; if (ft > frame) frame = ft
  }
  return {total, next, frame, frames, units, yields, F: F!, steps}
}
const jobsOf = (job: Job, R: number, kind: string, seed: number, id: number, blocks: number) =>
  Array.from({length: blocks}, (_, b) => job(rockShape((seed + b) * 7919, id, rockLevel(R)), lookOf(kind), seed + b, R, 'ts'))

function identical(a: Run, b: Run): string {
  for (const key of KEYS) {
    const x = a.F[key], y = b.F[key]
    if (x.length !== y.length) return key
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return key
  }
  const la = litPixels(a.F, -.48, -.62, .62), lb = litPixels(b.F, -.48, -.62, .62)
  for (let i = 0; i < la.length; i++) if (la[i] !== lb[i]) return 'lit'
  return a.units === b.units ? '' : 'units'
}

/** ArrayBuffer peak above the start while one job runs (sampled at every yield, untimed). */
function peak(job: Job, R: number, kind: string, seed: number, id: number) {
  const g = (globalThis as {gc?: () => void, Bun?: {gc: (f: boolean) => void}})
  const collect = () => g.Bun ? g.Bun.gc(true) : g.gc?.()
  collect()
  const at = () => process.memoryUsage().arrayBuffers
  const start = at(), it = jobsOf(job, R, kind, seed, id, 1)[0]
  let top = 0
  for (let r = it.next(); !r.done; r = it.next()) top = Math.max(top, at() - start)
  return top / 2 ** 20
}

/** Single-job yield ranges of each phase: silhouette (coverage, distances, skin), cracks + first field band, field rows,
 *  blur, normals/albedo. Old: one step each for silhouette and skin, one for the blur. New: bands of ceil(2^14/side) rows. */
function phases(steps: number[], old: boolean, R: number, seed: number, id: number) {
  const side = Math.ceil(R * 1.26 * 2), rows = Math.ceil(side / 8), skin = rockShape(seed * 7919, id, rockLevel(R)).skin.some(Boolean)
  const nb = Math.ceil(side / Math.max(1, Math.ceil((1 << 14) / side)))
  const sil = old ? 1 + (skin ? 1 : 0) : 3 * nb + (skin ? 2 * nb : 0), blur = old ? 1 : 4 * nb
  const cut = [sil, sil + 1, sil + rows, sil + rows + blur, steps.length]
  const names = ['silhouette', 'cracks+band0', 'field rows', 'blur', 'shading']
  return names.map((name, q) => {const part = steps.slice(q ? cut[q - 1] : 0, cut[q]); return {name, max: Math.max(0, ...part), sum: part.reduce((a, b) => a + b, 0)}})
}

const coldCase = args.find(a => a.startsWith('--cold-case='))?.slice(12)
const load = async (): Promise<Job | null> => basePath ? (await import(pathToFileURL(resolve(basePath)).href)).rockFieldJob : null

async function main() {
  setImpactRockBackend('ts')
  const base = await load()
  if (coldCase) {
    const [which, R, kind, seed, id] = coldCase.split(':')
    const job = which === 'base' ? base! : liveJob
    const r = drive(jobsOf(job, +R, kind, +seed, +id, 1))
    console.log(JSON.stringify({total: r.total, next: r.next, frame: r.frame}))
    return
  }
  const fmt = (x: number) => x.toFixed(2)
  if (args.includes('--cold')) {
    console.log(`\n${engine} cold: first job in a fresh process, TS backend (7 processes each, median ms)\n`)
    console.log('| R | kind | old total | new total | old busiest next | new busiest next | old busiest frame | new busiest frame |')
    console.log('| --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const [R, kind, seed, id] of CASES) {
      const take = (which: string) => {
        const xs = Array.from({length: 7}, () => JSON.parse(spawnSync(process.argv[0], [process.argv[1], `--base=${basePath}`, `--cold-case=${which}:${R}:${kind}:${seed}:${id}`], {encoding: 'utf8'}).stdout.trim().split('\n').pop()!))
        return ['total', 'next', 'frame'].map(k => median(xs.map(x => x[k])))
      }
      const o = take('base'), n = take('live')
      console.log(`| ${R} | ${kind} | ${fmt(o[0])} | ${fmt(n[0])} | ${fmt(o[1])} | ${fmt(n[1])} | ${fmt(o[2])} | ${fmt(n[2])} |`)
    }
    return
  }
  if (!base) throw new Error('pass --base=<copy of the former pixels.ts>')
  console.log(`\n${engine} warm, TS backend, ${runs} alternating runs per case, median ms (min in brackets); budget ${BUDGET} units/frame\n`)
  console.log('| case | blocks | old total | new total | old next | new next | old frame | new frame | frames old→new | yields old→new | bits |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const [R, kind, seed, id] of CASES) for (const blocks of [1, 4]) {
    const acc = {o: [] as Run[], n: [] as Run[]}
    let bits = ''
    for (let q = 0; q < runs + 2; q++) {
      const order = q & 1 ? ['o', 'n'] as const : ['n', 'o'] as const
      const got: Partial<Record<'o' | 'n', Run>> = {}
      for (const w of order) got[w] = drive(jobsOf(w === 'o' ? base : liveJob, R, kind, seed, id, blocks))
      if (q === 0) bits = identical(got.o!, got.n!) || 'same'
      if (q >= 2) { acc.o.push(got.o!); acc.n.push(got.n!) }
    }
    const m = (w: 'o' | 'n', k: 'total' | 'next' | 'frame') => `${fmt(median(acc[w].map(r => r[k])))} (${fmt(Math.min(...acc[w].map(r => r[k])))})`
    console.log(`| R${R} ${kind} ${seed}/${id} | ${blocks} | ${m('o', 'total')} | ${m('n', 'total')} | ${m('o', 'next')} | ${m('n', 'next')} | ${m('o', 'frame')} | ${m('n', 'frame')} | ${acc.o[0].frames}→${acc.n[0].frames} | ${acc.o[0].yields}→${acc.n[0].yields} | ${bits} |`)
  }
  console.log('\nPer phase, one block, median over runs of the busiest .next() / phase total ms (old → new)\n')
  console.log('| case | silhouette | cracks+band0 | field rows | blur | shading |')
  console.log('| --- | --- | --- | --- | --- | --- |')
  for (const [R, kind, seed, id] of CASES) {
    const per: {o: ReturnType<typeof phases>[], n: ReturnType<typeof phases>[]} = {o: [], n: []}
    for (let q = 0; q < runs + 2; q++) for (const w of (q & 1 ? ['o', 'n'] : ['n', 'o']) as ('o' | 'n')[]) {
      const r = drive(jobsOf(w === 'o' ? base : liveJob, R, kind, seed, id, 1))
      if (q >= 2) per[w].push(phases(r.steps, w === 'o', R, seed, id))
    }
    const cell = (p: number) => {const f = (w: 'o' | 'n', k: 'max' | 'sum') => fmt(median(per[w].map(x => x[p][k]))); return `${f('o', 'max')} / ${f('o', 'sum')} → ${f('n', 'max')} / ${f('n', 'sum')}`}
    console.log(`| R${R} ${kind} ${seed}/${id} | ${[0, 1, 2, 3, 4].map(cell).join(' | ')} |`)
  }
  if (engine === 'JSC') return
  console.log('\nArrayBuffer peak above start during one job, MiB (old → new)\n')
  for (const [R, kind, seed, id] of CASES) console.log(`R${R} ${kind}: ${fmt(peak(base, R, kind, seed, id))} → ${fmt(peak(liveJob, R, kind, seed, id))}`)
}
await main()
