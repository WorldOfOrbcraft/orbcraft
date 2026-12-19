// rtk proxy bun tools/perf/hydrology-0430.ts [--rounds N] [--only name,name] [--sizes 1441x721,3601x1801] [--no-native]
// 0.43: the hydrology passes against the Rust crate they were ported from. "0.40" runs the 0.40.0 sources (grid.rs
// through WebAssembly), "0.41" the first TypeScript ports, "0.42" and "0.43" the releases since and "now" this checkout
// (0.44 added the 0.43 column and fillDepressions, which has no native column: grid.rs op 0 is not timed here);
// "rust" is native/compute/grid.rs compiled for this machine (rustc -C opt-level=3, no target-cpu) and timed inside
// the process on the same input, kernel only (no marshalling, no Int32Array copies). Prepare the old trees once with
//   git archive v0.40.0 src | tar -x -C .local/src-0400   (and v0.41.0 → src-0410, v0.42.0 → src-0420, v0.43.0 → src-0430)
// Every timed result is compared with the 0.40 one (Object.is per value; rivers, basins and lakes by their JSON), and
// the native kernel's output with this checkout's, bit for bit. Warm medians in ms; each round alternates the order of
// the versions so that they share the machine's state.
import {execFileSync} from 'node:child_process'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {median} from '../../src/perf/stats'
import {stepM} from '../../src/core/sphereGrid'
import {valueNoiseHeight} from '../../src/terrain/valueNoise'
import * as hydrologyNow from '../../src/simulation/hydrology'
import {gridKernel as gridNow, receiverOrder} from '../../src/native/grid'

const args = process.argv.slice(2)
const value = (name: string) => args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined
const rounds = Number(value('rounds')) || 7
const only = value('only')?.split(',')
const sizes = (value('sizes') ?? '1441x721,3601x1801').split(',').map(s => s.split('x').map(Number) as [number, number])
const native = !args.includes('--no-native')
const old = async (version: string, path: string) => import(`../../.local/src-${version}/src/${path}`)
const versions = {'0.40': '0400', '0.41': '0410', '0.42': '0420', '0.43': '0430'} as const
type Hydrology = typeof hydrologyNow
const hydrology: Record<string, Hydrology> = {now: hydrologyNow}
const grids: Record<string, typeof gridNow> = {now: gridNow}
for (const [label, dir] of Object.entries(versions)) {
  hydrology[label] = await old(dir, 'simulation/hydrology.ts')
  grids[label] = (await old(dir, 'native/grid.ts')).gridKernel
}
const names = ['0.40', '0.41', '0.42', '0.43', 'now']

/** grid.rs as a native program: `grid <op> <input.f64> <output.f64> <rounds>` prints the median kernel time in ms. */
function buildNative(): string | undefined {
  if (!native) return undefined
  const dir = join(tmpdir(), 'orbcraft-grid-native'), source = join(dir, 'grid.rs'), exe = join(dir, process.platform === 'win32' ? 'grid.exe' : 'grid')
  mkdirSync(dir, {recursive: true})
  const kernel = readFileSync('native/compute/grid.rs', 'utf8').replace(/^\/\/!.*$/gm, '').replace(/^mod buffer;$/m, '')
  writeFileSync(source, `${kernel}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let op: u32 = a[1].parse().unwrap();
    let bytes = std::fs::read(&a[2]).unwrap();
    let data: Vec<f64> = bytes.chunks_exact(8).map(|b| f64::from_le_bytes(b.try_into().unwrap())).collect();
    let rounds: usize = a[4].parse().unwrap();
    let mut times = Vec::new();
    let mut out = Vec::new();
    for _ in 0..rounds + 1 {
        out.clear();
        let t = std::time::Instant::now();
        compute(op, &data, &mut out);
        times.push(t.elapsed().as_secs_f64() * 1e3);
        std::hint::black_box(&out);
    }
    times.remove(0);
    times.sort_by(|x, y| x.partial_cmp(y).unwrap());
    let bytes: Vec<u8> = out.iter().flat_map(|v| v.to_le_bytes()).collect();
    std::fs::write(&a[3], bytes).unwrap();
    println!("{}", times[times.len() / 2]);
}
`)
  try {
    execFileSync('rustc', ['--edition=2021', '-C', 'opt-level=3', '-C', 'codegen-units=1', '-A', 'dead_code', source, '-o', exe], {stdio: 'inherit'})
    return exe
  } catch (error) {
    console.error(`native build failed, rust column skipped: ${(error as Error).message}`)
    return undefined
  }
}
const exe = buildNative()

/** The kernel's input as grid.rs reads it (see src/native/grid.ts of 0.40): header, row steps, arrays. */
function kernelInput(op: number, g: hydrologyNow.FilledSurface['geometry'], arrays: ArrayLike<number>[]): Float64Array {
  const {width: w, height: h, columns: c, wrap} = g
  const data = new Float64Array(4 + h * 8 + arrays.reduce((s, a) => s + a.length, 0))
  data.set([w, h, c, +wrap])
  if (op === 1 || op === 2 || op === 6) for (let y = 0; y < h; y++) for (let d = 0; d < 8; d++) data[4 + y * 8 + d] = stepM(g, y, d)
  let offset = 4 + h * 8
  for (const a of arrays) {data.set(a, offset); offset += a.length}
  return data
}
function runNative(op: number, g: hydrologyNow.FilledSurface['geometry'], arrays: ArrayLike<number>[], expected: Float64Array): number | undefined {
  if (!exe) return undefined
  const dir = join(tmpdir(), 'orbcraft-grid-native'), input = join(dir, `in-${op}.f64`), output = join(dir, `out-${op}.f64`)
  const data = kernelInput(op, g, arrays)
  writeFileSync(input, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  const ms = Number(execFileSync(exe, [String(op), input, output, String(rounds)], {encoding: 'utf8'}).trim())
  const bytes = readFileSync(output), out = new Float64Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 8)
  let differ = 0
  for (let i = 0; i < out.length; i++) if (!Object.is(out[i], expected[i])) differ++
  // D-infinity calls atan2 and hypot: natively those of the platform's C library, which may round the last bit
  // otherwise than the libm the WebAssembly build (and so the TypeScript port) carries.
  if (differ && op !== 6) throw Error(`native op ${op} differs from this checkout in ${differ} values`)
  if (differ) console.error(`native op ${op}: ${differ} of ${out.length} values differ (platform libm)`)
  return ms
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}
const json = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

type Case = {name: string; size: string; runs: Record<string, () => unknown>; equal: (a: any, b: any) => boolean; rust?: () => number | undefined}
const rows: Record<string, unknown>[] = []

function time(c: Case) {
  if (only && !only.includes(c.name)) return
  const reference = c.runs['0.40']()
  for (const name of names) if (!c.equal(c.runs[name](), reference)) throw Error(`${c.name} ${c.size}: ${name} differs from 0.40`)
  const times: Record<string, number[]> = Object.fromEntries(names.map(n => [n, []]))
  for (let round = 0; round < rounds; round++) for (const name of round % 2 ? [...names].reverse() : names) {
    const t = performance.now()
    c.runs[name]()
    times[name].push(performance.now() - t)
  }
  const rust = c.rust?.()
  const row = {case: c.name, size: c.size, ...Object.fromEntries(names.map(n => [n, +median(times[n])!.toFixed(2)])), ...(rust === undefined ? {} : {rust: +rust.toFixed(2)}), identical: true}
  rows.push(row)
  console.log(JSON.stringify(row))
}

for (const [width, height] of sizes) {
  const size = `${width}×${height}`
  const values = new Float32Array(width * height), step = 360 / (width - 1)
  for (let y = 0; y < height; y++) {
    const lat = (90 - y * step) * Math.PI / 180
    for (let x = 0; x < width; x++) {
      const lon = (x * step - 180) * Math.PI / 180
      values[y * width + x] = valueNoiseHeight(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon), 42)
    }
  }
  const grid = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  const options = {radiusM: 6371008.8, minRiverAreaM2: 2e10, minLakeDepthM: 1}
  const surface = hydrologyNow.fillDepressions(grid, options), g = surface.geometry
  const receiver = hydrologyNow.flowDirectionsD8(surface)
  const directions = hydrologyNow.flowDirectionsDInf(surface)
  const run = (f: (h: Hydrology) => unknown) => Object.fromEntries(names.map(n => [n, () => f(hydrology[n])]))
  const filled = (a: hydrologyNow.FilledSurface, b: hydrologyNow.FilledSurface) => same(a.routing, b.routing) && same(a.outlet, b.outlet) &&
    same(a.lakeDepthM, b.lakeDepthM) && same(a.waterLevel.values, b.waterLevel.values)

  time({name: 'fillDepressions', size, equal: filled, runs: run(h => h.fillDepressions(grid, options))})

  time({name: 'flowDirectionsD8', size, equal: same, runs: run(h => h.flowDirectionsD8(surface)),
    rust: () => runNative(1, g, [surface.routing, surface.outlet], gridNow(1, g, surface.routing, surface.outlet))})
  time({name: 'flowDirectionsDInf', size, equal: (a, b) => same(a.receiverA, b.receiverA) && same(a.receiverB, b.receiverB) && same(a.fraction, b.fraction) && same(a.azimuthDeg, b.azimuthDeg), runs: run(h => h.flowDirectionsDInf(surface)),
    rust: () => runNative(6, g, [surface.routing, surface.outlet, [g.northM]], gridNow(6, g, surface.routing, surface.outlet, [g.northM]))})
  // What hydrology runs for the order: the kernel's Float64 result copied to an Int32Array before 0.43, receiverOrder now.
  time({name: 'topologicalOrder', size, equal: same, runs: Object.fromEntries(names.map(n => [n, n === 'now' ? () => receiverOrder(g, receiver) : () => Int32Array.from(grids[n](3, g, receiver))])),
    rust: () => runNative(3, g, [receiver], gridNow(3, g, receiver))})
  time({name: 'flowAccumulationD8', size, equal: same, runs: run(h => h.flowAccumulationD8(surface, receiver)),
    rust: () => runNative(4, g, [receiver, g.areaM2], gridNow(4, g, receiver, g.areaM2))})
  time({name: 'flowAccumulationDInf', size, equal: same, runs: run(h => h.flowAccumulationDInf(surface, directions)),
    rust: () => runNative(5, g, [directions.receiverA, directions.receiverB, directions.fraction, g.areaM2], gridNow(5, g, directions.receiverA, directions.receiverB, directions.fraction, g.areaM2))})
  const drainage = (a: hydrologyNow.DrainageAnalysis, b: hydrologyNow.DrainageAnalysis) => same(a.receiver, b.receiver) && same(a.accumulationM2, b.accumulationM2) &&
    same(a.basinLabels, b.basinLabels) && same(a.surface.routing, b.surface.routing) && json(a.rivers, b.rivers) && json(a.basins, b.basins) && json(a.lakes, b.lakes)
  time({name: 'analyzeDrainage', size, equal: drainage, runs: run(h => h.analyzeDrainage(grid, options))})
}
if (args.includes('--markdown')) {
  console.log(`\n| case | size | ${names.join(' | ')} | rust |\n|---|---|${names.map(() => '---:').join('|')}|---:|`)
  for (const r of rows) console.log(`| ${r.case} | ${r.size} | ${names.map(n => r[n]).join(' | ')} | ${r.rust ?? ''} |`)
}
