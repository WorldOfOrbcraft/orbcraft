import {expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'

// 0.42: `./terrain/epochs` imports the epoch kernel on demand. In a fresh process (the test runner shares modules
// between files, and other tests load the kernel), a large paint before loading runs the reference, starts the
// import and gives the kernel's bytes; after `loadEpochKernel` the same paint runs the kernel.
test('the epoch kernel loads on demand and paints the same bytes before and after', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-epoch-lazy-')), script = join(dir, 'lazy.ts')
  const epochs = resolve('src/terrain/epochs.ts').replaceAll('\\', '/')
  writeFileSync(script, `
    import {epochKernelLoaded, epochKernelStats, loadEpochKernel, paintEpochCells, setEpochKernelMemory, EPOCH_WASM_MIN_CELLS} from '${epochs}'
    const w = 400, h = Math.ceil(EPOCH_WASM_MIN_CELLS / w), elevations = new Float32Array(w * h)
    for (let i = 0; i < elevations.length; i++) elevations[i] = Math.sin(i * .013) * 3000 + Math.cos(i * .0007) * 1500
    const grid = {width: w, height: h, elevations, ice: undefined}
    const out = {} as Record<string, unknown>
    out.limit = setEpochKernelMemory(1 << 30)
    out.loadedBefore = epochKernelLoaded()
    const before = paintEpochCells(grid, {})
    out.runsBefore = epochKernelStats().runs
    out.loaded = await loadEpochKernel()
    out.retain = epochKernelStats().retainBytes
    const after = paintEpochCells(grid, {})
    out.runsAfter = epochKernelStats().runs
    out.same = Buffer.from(before.pixels).equals(Buffer.from(after.pixels)) && Buffer.from(before.ocean).equals(Buffer.from(after.ocean))
    console.log(JSON.stringify(out))
  `)
  try {
    const run = Bun.spawnSync([process.execPath, script], {stdout: 'pipe', stderr: 'pipe'})
    expect(run.stderr.toString()).toBe('')
    const out = JSON.parse(run.stdout.toString().trim().split('\n').pop()!)
    expect(out).toEqual({limit: 128 * 1024 * 1024, loadedBefore: false, runsBefore: 0, loaded: true, retain: 1 << 30, runsAfter: 1, same: true})
  } finally {rmSync(dir, {recursive: true, force: true})}
})
