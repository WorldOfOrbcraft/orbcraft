import {expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'

// 0.44: `./gpu/planet-discs` and `./simulation/impact-rock` import their kernels on demand. In a fresh process (the
// test runner shares modules between files, and other tests load the kernels), a large relief or bake before loading
// runs TypeScript and starts the import; after the load the same call runs the kernel and gives the same bytes.
const run = (source: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-kernel-lazy-')), script = join(dir, 'lazy.ts')
  writeFileSync(script, source)
  try {
    const child = Bun.spawnSync([process.execPath, script], {stdout: 'pipe', stderr: 'pipe'})
    expect(child.stderr.toString()).toBe('')
    return JSON.parse(child.stdout.toString().trim().split('\n').pop()!)
  } finally {rmSync(dir, {recursive: true, force: true})}
}
const src = (path: string) => resolve(path).replaceAll('\\', '/')

test('the disc relief kernel loads on demand and gives the same slopes before and after', () => {
  const out = run(`
    import {createDiscRelief, discReliefKernelLoaded, loadDiscReliefKernel} from '${src('src/gpu/discs/relief.ts')}'
    import {DISC_RELIEF_NATIVE_COLD_CELLS} from '${src('src/native/cold.ts')}'
    const height = Math.ceil(Math.sqrt(DISC_RELIEF_NATIVE_COLD_CELLS / 2)), width = 2 * height
    const samples = new Int16Array(width * height)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin(i * .013) * 3000 + Math.cos(i * .0007) * 1500)
    const input = {width, height, samples, radiusM: 1737400}
    const out = {} as Record<string, unknown>
    out.loadedBefore = discReliefKernelLoaded()
    const before = createDiscRelief(input)
    const native = await import('${src('src/native/discRelief.ts')}')
    out.memoryBefore = native.discReliefMemoryBytes()
    out.loaded = await loadDiscReliefKernel()
    const after = createDiscRelief(input)
    out.memoryAfter = native.discReliefMemoryBytes() > 0
    out.same = Buffer.from(before.slopes).equals(Buffer.from(after.slopes))
    out.ts = Buffer.from(createDiscRelief({...input, backend: 'ts'}).slopes).equals(Buffer.from(after.slopes))
    console.log(JSON.stringify(out))
  `)
  expect(out).toEqual({loadedBefore: false, memoryBefore: 0, loaded: true, memoryAfter: true, same: true, ts: true})
})

test('the impact rock kernel loads on demand and bakes the same field before and after', () => {
  const out = run(`
    import {impactRockKernelLoaded, impactRockKernelStats, loadImpactRockKernel, releaseImpactRockKernel, rockField, rockLevel, rockLook, rockShape} from '${src('src/simulation/impactRock.ts')}'
    const look = rockLook({material: 'rock', color: '#386c54', accent: '#9bcf72', shadow: '#1c4035', atmosphere: .65})
    const R = 90, shape = rockShape(7, 1, rockLevel(R))
    const out = {} as Record<string, unknown>
    out.loadedBefore = impactRockKernelLoaded()
    releaseImpactRockKernel()
    const before = rockField(shape, look, 7, R)
    out.callsBefore = impactRockKernelStats().calls
    out.loaded = await loadImpactRockKernel()
    const after = rockField(shape, look, 7, R)
    out.kernelRan = impactRockKernelStats().calls > 0
    out.same = ['cov', 'h', 'idx', 'nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'ao', 'gloss', 'heat'].every(k =>
      Buffer.from(before[k].buffer, before[k].byteOffset, before[k].byteLength).equals(Buffer.from(after[k].buffer, after[k].byteOffset, after[k].byteLength)))
    console.log(JSON.stringify(out))
  `)
  expect(out).toEqual({loadedBefore: false, callsBefore: 0, loaded: true, kernelRan: true, same: true})
})
