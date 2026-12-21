import {test, expect} from 'bun:test'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepareHex} from '../../src/agent/hex'

test('hex CSV exports settled coordinates and costs with default settings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbcraft-hex-'))
  try {
    const scene = await prepareHex({maxCost: 0})
    const path = join(dir, scene.files.csv)
    await scene.write('csv', path)
    expect(await readFile(path, 'utf8')).toBe('gx,gy,cost\n0,0,0\n')
    await expect(scene.write('csv', path)).rejects.toThrow()
  } finally { await rm(dir, {recursive: true, force: true}) }
})
