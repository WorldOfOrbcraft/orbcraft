import {expect, test} from 'bun:test'
import {Buffer} from 'node:buffer'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {writeUnity} from '../../src/agent/unity'
import {prepare} from '../../src/production/scene'

test('Unity custom package binds the mesh, material and maps with meter-scale clockwise geometry', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbcraft-unity-'))
  const path = join(directory, 'planet-unity.unitypackage')
  try {
    const scene = prepare({segments: 16, exaggeration: 0})
    const original = scene.mesh.positions.slice()
    const details = await writeUnity(scene, path, 2)
    expect(scene.mesh.positions).toEqual(original)
    expect(details.assetCount).toBe(6)
    expect(details.dimensionsM).toEqual([2, 2, 2])
    await expect(writeUnity(scene, path, 1)).rejects.toMatchObject({code: 'EEXIST'})
    await expect(writeUnity(scene, path, 0.001)).rejects.toThrow('diameterM')
    const archive = gunzipSync(await readFile(path))
    const entries = new Map<string, Buffer>()
    for (let offset = 0; archive[offset];) {
      const name = archive.toString('ascii', offset, offset+100).replace(/\0.*$/, '')
      const size = Number.parseInt(archive.toString('ascii', offset+124, offset+135), 8)
      const start = offset+512
      entries.set(name, archive.subarray(start, start+size))
      offset = start + Math.ceil(size/512)*512
    }
    const assets = new Map<string, {guid: string; content: Buffer; meta: string}>()
    for (const [entry, bytes] of entries) {
      if (!entry.endsWith('/pathname')) continue
      const guid = entry.split('/')[0]
      const meta = entries.get(guid+'/asset.meta')!.toString()
      expect(meta).toContain('guid: '+guid)
      assets.set(bytes.toString().split('/').at(-1)!, {guid, content: entries.get(guid+'/asset')!, meta})
    }
    expect(assets.size).toBe(6)
    const mesh = assets.get('Planet.asset')!, material = assets.get('Surface.mat')!
    const prefab = assets.get('Planet.prefab')!.content.toString()
    expect(prefab).toContain('fileID: 4300000, guid: '+mesh.guid)
    expect(prefab).toContain('fileID: 2100000, guid: '+material.guid)
    const shader = material.content.toString()
    for (const [name, slots] of [
      ['Albedo.png', ['_MainTex']], ['Normal.png', ['_BumpMap']],
      ['Metallic-Occlusion-Smoothness.png', ['_MetallicGlossMap', '_OcclusionMap']],
    ] as const) {
      const texture = assets.get(name)!
      expect(texture.content.readUInt32BE(16)).toBe(17)
      expect(texture.content.readUInt32BE(20)).toBe(9)
      for (const slot of slots) expect(shader).toContain(`${slot}:\n        m_Texture: {fileID: 2800000, guid: ${texture.guid}`)
    }
    expect(assets.get('Albedo.png')!.meta).toContain('sRGBTexture: 1')
    expect(assets.get('Normal.png')!.meta).toContain('textureType: 1')
    expect(assets.get('Metallic-Occlusion-Smoothness.png')!.meta).toContain('sRGBTexture: 0')
    const geometry = mesh.content.toString()
    const vertexData = Buffer.from(geometry.match(/_typelessdata: ([a-f0-9]+)/)![1], 'hex')
    const indexData = Buffer.from(geometry.match(/m_IndexBuffer: ([a-f0-9]+)/)![1], 'hex')
    const vertex = (index: number) => Array.from({length: 12}, (_, field) => vertexData.readFloatLE(48 * index + field * 4))
    const [a, b, c] = [0, 2, 4].map(offset => vertex(indexData.readUInt16LE(offset)))
    const ab = b.map((x, i) => x-a[i]), ac = c.map((x, i) => x-a[i])
    const cross = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]]
    expect(cross.reduce((sum, x, i) => sum + x*a[3+i], 0)).toBeLessThan(0)
    const prime = vertex(4*17+8)
    expect(prime[2]).toBeCloseTo(1)
    expect(prime[8]).toBeCloseTo(0)
    expect(prime[6]).toBe(-1)
    expect(prime[9]).toBe(-1)
    expect(vertex(0)[10]).toBeCloseTo(0.5/17)
    expect(vertex(0)[11]).toBeCloseTo(1-0.5/9)
  } finally {
    await rm(directory, {recursive: true, force: true})
  }
})
