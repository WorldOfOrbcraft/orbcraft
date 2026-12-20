// rtk proxy bun tools/perf/refresh-baseline.ts [--runs 3] [--baseline artifacts/perf/baseline.jsonl] [--isolate rows|suites|none] [--write]
// 0.44: refresh the timings of the library baseline without touching its results. Runs tools/perf/library.ts `--runs`
// times, each in a fresh process against the current `dist` (build:lib first), and takes per row the median of the
// runs' medians. Nothing is written unless every run has exactly the baseline's rows, every result hash equals the
// baseline's, and the platform is the baseline's: a refresh records new timings of the same results, never new
// results. Without --write it only prints the old and new medians.
// 0.46: every run passes --isolate=rows to library.ts by default, so each row is timed in its own process and no longer
// depends on the rows ahead of it; `--isolate suites` runs one process per suite, `--isolate none` the whole suite in one.
import {execFileSync} from 'node:child_process'
import {readFileSync, writeFileSync} from 'node:fs'
import {median} from '../../src/perf/stats'

const args = process.argv.slice(2)
const value = (name: string) => args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined
const file = value('baseline') ?? 'artifacts/perf/baseline.jsonl'
const runs = Number(value('runs') ?? 3)
if (!(Number.isInteger(runs) && runs >= 1)) throw RangeError('--runs must be a positive integer')
const isolate = value('isolate') ?? 'rows'
if (!['rows', 'suites', 'none'].includes(isolate)) throw RangeError('--isolate takes rows, suites or none')
const libraryArgs = ['tools/perf/library.ts', ...(isolate === 'none' ? [] : [`--isolate=${isolate}`])]

type Row = {runtime: string; version: string; platform: string; arch: string; name: string; medianMs: number; hash: string}
const parse = (text: string) => text.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Row)
const baseline = parse(readFileSync(file, 'utf8'))
const names = new Set(baseline.map(row => row.name))
if (names.size !== baseline.length) throw Error(`${file} repeats a row name`)

const samples = new Map<string, number[]>(baseline.map(row => [row.name, []]))
const problems: string[] = []
let environment: Pick<Row, 'runtime' | 'version' | 'platform' | 'arch'> | undefined
for (let run = 0; run < runs; run++) {
  // library.ts without --baseline: it prints one row per case and judges nothing; this script compares.
  const rows = parse(execFileSync(process.execPath, libraryArgs, {encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'], timeout: 1_800_000}))
  const seen = new Set<string>()
  for (const row of rows) {
    const expected = baseline.find(b => b.name === row.name)
    if (!expected) {problems.push(`run ${run + 1}: "${row.name}" is not in the baseline`); continue}
    if (seen.has(row.name)) problems.push(`run ${run + 1}: "${row.name}" printed twice`)
    seen.add(row.name)
    if (row.platform !== expected.platform) problems.push(`run ${run + 1}: "${row.name}" ran on ${row.platform}, the baseline on ${expected.platform}`)
    else if (row.hash !== expected.hash) problems.push(`run ${run + 1}: "${row.name}" result differs from the baseline`)
    samples.get(row.name)!.push(row.medianMs)
    environment = {runtime: row.runtime, version: row.version, platform: row.platform, arch: row.arch}
  }
  for (const name of names) if (!seen.has(name)) problems.push(`run ${run + 1}: "${name}" missing`)
  console.error(`run ${run + 1} of ${runs} (isolate: ${isolate}): ${rows.length} rows`)
}

const refreshed = baseline.map(row => ({...row, ...environment, medianMs: median(samples.get(row.name)!) ?? row.medianMs}))
console.log('| case | baseline ms | now ms | ratio |\n|---|---:|---:|---:|')
for (let k = 0; k < baseline.length; k++) {
  const before = baseline[k].medianMs, after = refreshed[k].medianMs
  console.log(`| ${baseline[k].name} | ${before.toFixed(3)} | ${after.toFixed(3)} | ${(after / before).toFixed(2)} |`)
}
if (problems.length) {
  console.error(`not refreshed, ${problems.length} problems:\n${problems.join('\n')}`)
  process.exit(1)
}
if (args.includes('--write')) {
  writeFileSync(file, refreshed.map(row => JSON.stringify(row)).join('\n') + '\n')
  console.error(`${file}: ${refreshed.length} rows, timings refreshed, results unchanged`)
} else console.error('results match the baseline; pass --write to record the timings')
