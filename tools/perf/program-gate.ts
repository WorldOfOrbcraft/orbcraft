// Measures what the program gate (src/gpu/programGate.ts) saves in a real headless Chrome: for each set of programs,
// how long a plain compile blocks the main thread, against how long the gate's calls take and how long frames run
// while the driver links in the background. docs/program-gate.md.
//
//   bun tools/perf/program-gate.ts [--angle swiftshader|d3d11|gl] [--sources module.ts ...] [--runs 3] [--json out.json]
//
// A sources module default-exports Record<name, {vertex: string, fragment: string}[]>, one entry per program set
// (a consumer's shaders, for instance). Without --sources the disc programs of this repository are measured.
import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {discFragment, discVertex} from '../../src/gpu/discs/shaders'
import {naturalFragment} from '../../src/gpu/discs/natural'
import type {ProgramSources} from '../../src/gpu/programGate'

type Cases = Record<string, ProgramSources[]>

interface Measure {
  set: string
  angle: string
  parallel: boolean
  programs: number
  /** Main thread blocked by compile + link + link status of every program, plain compile. */
  syncMs: number
  /** Main thread spent in the gate's request calls. */
  requestMs: number
  /** Longest single gate call (request or poll) while the driver linked. */
  longestCallMs: number
  /** Until every program settled, polled once a frame. */
  readyMs: number
  /** Longest interval between two animation frames while programs were in flight. */
  longestFrameMs: number
  frames: number
  linked: number
}

function option(name: string): string[] {
  const values: string[] = []
  for (let i = 0; i < process.argv.length; i++) if (process.argv[i] === name && process.argv[i + 1]) values.push(process.argv[i + 1])
  return values
}

function discCases(): Cases {
  return {
    'orbcraft discs (default, strokes, natural, natural+field)': [
      {vertex: discVertex, fragment: discFragment(false)},
      {vertex: discVertex, fragment: discFragment(true)},
      {vertex: discVertex, fragment: naturalFragment(false, false, false)},
      {vertex: discVertex, fragment: naturalFragment(true, true, false)},
    ],
  }
}

const angle = option('--angle')[0] ?? 'swiftshader'
const runs = Number(option('--runs')[0] ?? 3)
const cases: Cases = {}
const modules = option('--sources')
if (!modules.length) Object.assign(cases, discCases())
for (const file of modules) Object.assign(cases, (await import(pathToFileURL(resolve(file)).href) as {default: Cases}).default)

const built = await Bun.build({entrypoints: [resolve(import.meta.dir, '../../src/gpu/programGate.ts')], format: 'esm'})
if (!built.success) throw new AggregateError(built.logs, 'Gate bundle failed')
const gateCode = await built.outputs[0].text()

const browser = await chromium.launch({headless: true, args: [
  '--use-gl=angle', `--use-angle=${angle}`, '--enable-unsafe-swiftshader', '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache',
]})
const results: Measure[] = []
try {
  for (const [set, sources] of Object.entries(cases)) {
    for (let run = 0; run < runs; run++) {
      const page = await browser.newPage()
      await page.setContent('<body></body>')
      const result = await page.evaluate(async ([code, list, tag]) => {
        const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
        const {createProgramGate} = await import(url) as typeof import('../../src/gpu/programGate')
        URL.revokeObjectURL(url)
        // A distinct comment per run and mode keeps any compile cache out of the measurement.
        const unique = (mode: string) => list.map(s => ({vertex: s.vertex, fragment: `${s.fragment}\n// ${tag} ${mode}`}))
        function context() {
          const gl = document.createElement('canvas').getContext('webgl2')
          if (!gl) throw Error('No WebGL 2')
          return gl
        }
        const syncGl = context()
        const plain = unique('sync')
        const syncGate = createProgramGate(syncGl, (i: number) => plain[i], {background: false})
        let start = performance.now()
        for (let i = 0; i < plain.length; i++) syncGate.get(i)
        const syncMs = performance.now() - start
        syncGate.dispose()

        const gl = context()
        const parallel = Boolean(gl.getExtension('KHR_parallel_shader_compile'))
        const sources = unique('gate')
        const gate = createProgramGate(gl, (i: number) => sources[i], {schedule: false})
        start = performance.now()
        let longestCallMs = 0
        for (let i = 0; i < sources.length; i++) {
          const t = performance.now()
          gate.request(i)
          longestCallMs = Math.max(longestCallMs, performance.now() - t)
        }
        const requestMs = performance.now() - start
        let frames = 0, longestFrameMs = 0, last = performance.now()
        while (gate.pending()) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const now = performance.now()
          longestFrameMs = Math.max(longestFrameMs, now - last)
          last = now
          frames++
          const t = performance.now()
          gate.poll()
          longestCallMs = Math.max(longestCallMs, performance.now() - t)
          if (now - start > 300_000) throw Error('Programs did not settle')
        }
        // Without the extension the gate links on get, as the plain compile did.
        for (let i = 0; i < sources.length; i++) {
          const t = performance.now()
          gate.get(i)
          longestCallMs = Math.max(longestCallMs, performance.now() - t)
        }
        const readyMs = performance.now() - start
        let linked = 0
        for (let i = 0; i < sources.length; i++) if (gate.state(i) === 'ready') linked++
        gate.dispose()
        for (const made of [syncGl, gl]) made.getExtension('WEBGL_lose_context')?.loseContext()
        return {parallel, programs: list.length, syncMs, requestMs, longestCallMs, readyMs, longestFrameMs, frames, linked}
      }, [gateCode, sources, `${set} ${run} ${Date.now()}`] as const)
      await page.close()
      results.push({set, angle, ...result})
      const r = results.at(-1)!
      console.log(`${set} [${angle}] run ${run + 1}: plain ${r.syncMs.toFixed(1)} ms blocked; gate ${r.requestMs.toFixed(1)} ms to issue, ` +
        `longest call ${r.longestCallMs.toFixed(1)} ms, ready after ${r.readyMs.toFixed(0)} ms, longest frame ${r.longestFrameMs.toFixed(1)} ms ` +
        `(${r.frames} frames, parallel ${r.parallel}, ${r.linked}/${r.programs} linked)`)
    }
  }
} finally {
  await browser.close()
}
const out = option('--json')[0]
if (out) await Bun.write(out, JSON.stringify({date: new Date().toISOString(), angle, runs, results}, null, 1))
