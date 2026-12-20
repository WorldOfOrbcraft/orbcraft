#!/usr/bin/env bun
// Self time of each function over the CPU profiles of an isolated library run (0.47).
//
//   bun tools/perf/library.ts --isolate=rows --profile <dir>
//   bun tools/perf/profile-rows.ts <dir> [--top 25] [--json]
//
// Every `.cpuprofile` in <dir> (Chrome DevTools format, as Bun's --cpu-prof writes it) is read; a sample's time goes to
// the function on top of its stack. Functions are keyed by name, file and line, so the same function seen by several
// rows is summed, and each is listed with the rows (profiles) where it spent the most. Times are milliseconds of samples,
// setup included; `(garbage collector)`, `(program)` and `(idle)` are listed as they come.
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

interface ProfileNode {id: number; callFrame: {functionName: string; url: string; lineNumber: number}; children?: number[]}
interface Profile {nodes: ProfileNode[]; samples: number[]; timeDeltas: number[]}

const args = process.argv.slice(2)
const dir = args.find(arg => !arg.startsWith('--'))
if (!dir) throw Error('usage: bun tools/perf/profile-rows.ts <dir> [--top N] [--json]')
const top = Number(args.includes('--top') ? args[args.indexOf('--top') + 1] : 25)
const totals = new Map<string, {name: string; at: string; ms: number; rows: Map<string, number>}>()
let all = 0
for (const file of readdirSync(dir).filter(name => name.endsWith('.cpuprofile')).sort()) {
  const profile: Profile = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  const row = file.slice(0, -'.cpuprofile'.length)
  for (let i = 0; i < profile.samples.length; i++) {
    // The delta before a sample is the time it stands for (as DevTools counts it).
    const ms = (profile.timeDeltas[i] ?? 0) / 1000, node = byId.get(profile.samples[i])
    if (!node || !(ms > 0)) continue
    const {functionName, url, lineNumber} = node.callFrame
    const at = url ? `${relative(process.cwd(), url.replace(/^file:\/\/\/?/, '')).replaceAll('\\', '/')}:${lineNumber + 1}` : ''
    const key = `${functionName}|${at}`
    const entry = totals.get(key) ?? {name: functionName || '(anonymous)', at, ms: 0, rows: new Map()}
    entry.ms += ms
    entry.rows.set(row, (entry.rows.get(row) ?? 0) + ms)
    totals.set(key, entry)
    all += ms
  }
}
const list = [...totals.values()].sort((a, b) => b.ms - a.ms).slice(0, top)
  .map(entry => ({name: entry.name, at: entry.at, ms: +entry.ms.toFixed(1), share: +(entry.ms / all).toFixed(4),
    rows: [...entry.rows].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([row, ms]) => `${row} ${ms.toFixed(0)}`)}))
if (args.includes('--json')) console.log(JSON.stringify({totalMs: +all.toFixed(1), functions: list}))
else {
  console.log(`${all.toFixed(0)} ms of samples`)
  for (const entry of list) console.log(`${entry.ms.toFixed(1).padStart(9)} ${(100 * entry.share).toFixed(1).padStart(5)}%  ${entry.name}  ${entry.at}  [${entry.rows.join('; ')}]`)
}
