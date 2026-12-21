import {deepStrictEqual} from 'node:assert/strict'
import {cpus} from 'node:os'
import {executionProfile} from '../src/core/executionProfile'
import {median} from '../src/perf/stats'
import {compileEquilibriumTideField, prepareEquilibriumTideFrame, type TideDirection} from '../src/physics/tide'
import {equilibriumTideM} from '../src/simulation/gravity'

const radius = 6.371e6, gravity = 9.81
const frameCount = 12
const batchesPerSample = 10
const sources = Array.from({length: frameCount}, (_, i) => {
  const moonPhase = .23 * i, sunPhase = .019 * i
  const moonDistance = 3.844e8 * (1 + .05 * Math.cos(moonPhase))
  return [
    {mu: 4.9049e12, positionM: [moonDistance * Math.cos(moonPhase), moonDistance * Math.sin(moonPhase), 3.2e7 * Math.sin(.11 * i)] as const},
    {mu: 1.3271244e20, positionM: [1.49e11 * Math.cos(sunPhase), 1.49e11 * Math.sin(sunPhase), 1.2e10 * Math.cos(.07 * i)] as const},
  ]
})

function makeSites(width: number, height: number, phase: number): TideDirection[] {
  return Array.from({length: width * height}, (_, i) => {
    const lon = ((i % width) + .5) * (2 * Math.PI / width) + phase
    const lat = (Math.floor(i / width) + .5) * (Math.PI / height) - Math.PI / 2
    return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
  })
}

function compare(name: string, frameLength: number, siteCount: number,
  baseline: (out: Float64Array[]) => void, planned: (out: Float64Array[]) => void) {
  const oldOut = Array.from({length: frameLength}, () => new Float64Array(siteCount))
  const newOut = Array.from({length: frameLength}, () => new Float64Array(siteCount))
  function time(run: typeof baseline, out: Float64Array[]) {
    const start = performance.now()
    for (let i = 0; i < batchesPerSample; i++) run(out)
    return (performance.now() - start) / batchesPerSample
  }
  for (let i = 0; i < 3; i++) {
    baseline(oldOut)
    planned(newOut)
    deepStrictEqual(newOut, oldOut)
  }
  const oldMs: number[] = [], newMs: number[] = []
  for (let i = 0; i < 7; i++) {
    if (i % 2 === 0) {
      oldMs.push(time(baseline, oldOut))
      newMs.push(time(planned, newOut))
    } else {
      newMs.push(time(planned, newOut))
      oldMs.push(time(baseline, oldOut))
    }
    deepStrictEqual(newOut, oldOut)
  }
  const baselineMs = median(oldMs)!, plannedMs = median(newMs)!
  console.log(JSON.stringify({name, frames: frameLength, siteCount, baselineMs, plannedMs, speedup: baselineMs / plannedMs, exact: true}))
}

console.log(JSON.stringify({runtime: Bun.version, platform: process.platform, cpu: cpus()[0]?.model, baseline: 'equilibriumTideM', batchesPerSample}))
for (const profile of ['realtime', 'offline'] as const) {
  const {width, height} = executionProfile(profile).climate
  const grids = Array.from({length: frameCount}, (_, i) => makeSites(width, height, i * .037))
  const sites = grids[0]
  function fillBaseline(out: Float64Array, normals: readonly TideDirection[], sourceFrame: typeof sources[number]) {
    for (let i = 0; i < normals.length; i++) out[i] = equilibriumTideM(radius, gravity, normals[i], sourceFrame)
  }
  compare(`${profile}/cold-plan`, 1, sites.length,
    out => fillBaseline(out[0], sites, sources[0]),
    out => { compileEquilibriumTideField(radius, gravity, sites).evaluate(sources[0], out[0]) },
  )
  const plan = compileEquilibriumTideField(radius, gravity, sites)
  compare(`${profile}/changing-time`, frameCount, sites.length,
    out => { for (let t = 0; t < frameCount; t++) fillBaseline(out[t], sites, sources[t]) },
    out => { for (let t = 0; t < frameCount; t++) plan.evaluate(sources[t], out[t]) },
  )
  const tiles = grids.slice(0, 4)
  const tilePlans = tiles.map(normals => compileEquilibriumTideField(radius, gravity, normals))
  compare(`${profile}/changing-time-and-prepared-tiles`, frameCount, sites.length,
    out => { for (let t = 0; t < frameCount; t++) fillBaseline(out[t], tiles[t % tiles.length], sources[t]) },
    out => { for (let t = 0; t < frameCount; t++) tilePlans[t % tiles.length].evaluate(sources[t], out[t]) },
  )
  compare(`${profile}/changing-time-and-fresh-sites`, frameCount, sites.length,
    out => { for (let t = 0; t < frameCount; t++) fillBaseline(out[t], grids[t], sources[t]) },
    out => {
      for (let t = 0; t < frameCount; t++) {
        const heightAt = prepareEquilibriumTideFrame(radius, gravity, sources[t])
        for (let i = 0; i < sites.length; i++) out[t][i] = heightAt(grids[t][i])
      }
    },
  )
}
