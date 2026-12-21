import {deepStrictEqual} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {mkdtemp, unlink, rmdir, writeFile} from 'node:fs/promises'
import {cpus, tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {CoupledRadiationStage, initializeRadiationCell} from '../src/physics/relativity/coupledSpacetimeRadiation'
import {createDynamicMetricSample} from '../src/physics/relativity/dynamicMetricTypes'
import {createSpacetimeGrid} from '../src/physics/relativity/spacetimeInitialData'

const baseline = '74a7154f'
const repo = fileURLToPath(new URL('../', import.meta.url))
const sourcePath = 'src/physics/relativity/coupledSpacetimeRadiation.ts'
const sourceDirectory = dirname(join(repo, sourcePath))
const grid = createSpacetimeGrid({nx: 32, ny: 24, nz: 16})

function fixture(changed: boolean) {
  const metrics = Array.from({length: grid.totalPoints}, (_, p) => {
    const g = createDynamicMetricSample()
    const s = Math.sin(0.017 * p + (changed ? 0.7 : 0))
    const c = Math.cos(0.023 * p + (changed ? 0.4 : 0))
    Object.assign(g, {
      alpha: 1 + 0.08 * s, beta1: 0.09 * c, beta2: 0.12 * s, beta3: 0.05,
      g11: 1 + 0.07 * c, g12: 0.04 * s, g13: 0.03, g22: 1.3, g23: -0.1 * c, g33: 0.85,
      dtAlpha: 0.02 * s, dtBeta1: 0.01 * c, dtBeta2: 0.02, dtBeta3: -0.03 * s,
      dtG11: 0.01, dtG12: 0.02 * c, dtG13: -0.01, dtG22: 0.04 * s, dtG23: -0.03, dtG33: 0.02,
    })
    for (const derivatives of [g.dAlpha, g.dBeta, g.dGamma]) {
      for (let k = 0; k < derivatives.length; k++) {
        derivatives[k] = 0.004 * (s + c * (k % 3) - k / derivatives.length)
      }
    }
    return g
  })
  const q = metrics.map((g, p) => {
    const u = p * 0.041 + (changed ? 1.4 : 0)
    return initializeRadiationCell({
      E: 1.1 + 0.2 * Math.sin(u), fx: 0.48 * Math.cos(u), fy: 0.42 * Math.sin(u), fz: -0.17,
    }, g)
  })
  return {metrics, q}
}

type StageConstructor = typeof CoupledRadiationStage

function run(Stage: StageConstructor, {metrics, q}: ReturnType<typeof fixture>, verify = false) {
  const stage = new Stage(grid, 'levermore')
  const moments = verify ? q.map((state, p) => stage.sample(p, state, metrics[p]!)) : undefined
  if (!verify) {
    for (let p = 0; p < q.length; p++) stage.sample(p, q[p]!, metrics[p]!)
  }
  stage.addPeriodicFluxes(q)
  return {moments, rhs: stage.rhs, rate: stage.courantRate, work: stage.metricWork}
}

import {requireMedian as median} from '../src/perf/stats'

const scratch = await mkdtemp(join(tmpdir(), 'orbcraft-radiation-'))
const baselineFile = join(scratch, 'baseline.ts')
try {
  const raw = execFileSync('rtk', ['proxy', 'git', 'show', `${baseline}:${sourcePath}`], {cwd: repo, encoding: 'utf8'})
  // Load the committed stage verbatim apart from resolving its relative imports.
  const moduleText = raw.replace(/from '\.\/([^']+)'/g, (_, name: string) =>
    `from '${pathToFileURL(join(sourceDirectory, `${name}.ts`)).href}'`,
  )
  await writeFile(baselineFile, moduleText)
  const {CoupledRadiationStage: Baseline} = await import(pathToFileURL(baselineFile).href) as {
    CoupledRadiationStage: StageConstructor
  }
  const fixtures = [fixture(false), fixture(true)]
  for (const input of fixtures) {
    deepStrictEqual(run(CoupledRadiationStage, input, true), run(Baseline, input, true))
  }
  console.log(`Bun ${Bun.version} · ${process.platform}/${process.arch} · ${cpus()[0]?.model}`)
  console.log(`${grid.nx} × ${grid.ny} × ${grid.nz} · baseline ${baseline} · outputs bit-for-bit equal`)
  for (const includeFixture of [false, true]) {
    const baselineTimes: number[] = [], updatedTimes: number[] = []
    let checksum = 0
    function measure(Stage: StageConstructor, changed: boolean) {
      const start = performance.now()
      const result = run(Stage, includeFixture ? fixture(changed) : fixtures[Number(changed)]!)
      const elapsed = performance.now() - start
      checksum += result.work + result.rate + result.rhs.at(-1)!.eK
      return elapsed
    }
    for (let sample = 0; sample < 32; sample++) {
      const changed = sample % 4 >= 2
      const baselineFirst = sample % 2 === 0
      const first = measure(baselineFirst ? Baseline : CoupledRadiationStage, changed)
      const second = measure(baselineFirst ? CoupledRadiationStage : Baseline, changed)
      if (sample >= 8) {
        baselineTimes.push(baselineFirst ? first : second)
        updatedTimes.push(baselineFirst ? second : first)
      }
    }
    const before = median(baselineTimes), after = median(updatedTimes)
    console.log(`${includeFixture ? 'Fixture + stage' : 'Stage with construction'}: ${before.toFixed(3)} ms → ${after.toFixed(3)} ms · ${(before / after).toFixed(2)}× · checksum ${checksum.toPrecision(9)}`)
  }
} finally {
  await unlink(baselineFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  await rmdir(scratch)
}
