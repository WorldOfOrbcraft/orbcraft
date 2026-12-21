import {expect, test} from 'bun:test'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {crc32, inflateSync} from 'node:zlib'
import {writeApng} from '../../src/production/apng'
import {systemPixels,writeSystemVideo} from '../../src/agent/systemRender'
import type {SystemScene} from '../../src/agent/systemTypes'

test('system APNG damage regions reconstruct every full frame including empty and offscreen regions',async()=>{
  const scene:SystemScene={width:161,height:97,fps:20,duration:1,span:10,background:'#111222',segments:32,bodies:[
    {name:'Planet',x:0,y:0,z:0,vx:0,vy:0,vz:0,radius:4,color:'#cc3388'},
    {name:'Moon',x:-14,y:1,z:5,vx:28,vy:-2,vz:0,radius:.4,color:'#999999'},
  ]}
  await withOutput(async path=>{
    await writeSystemVideo(scene,'apng',path)
    const {images}=decodeApng(await readFile(path))
    expect(images).toHaveLength(20)
    for (const [i,image] of images.entries())
      expect(image.pixels.equals(systemPixels(scene,i/scene.fps))).toBe(true)
  })
})

async function withOutput(run: (path: string) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'orbcraft-apng-'))
  try {
    await run(join(folder, 'test.png'))
  } finally {
    await rm(folder, {recursive: true, force: true})
  }
}

function decodeApng(file: Buffer) {
  expect([...file.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  let canvas: Buffer = Buffer.alloc(0), stride = 0, sequence = 0
  let count = 0, control: Buffer | undefined
  const images: {pixels: Buffer; rect: number[]; delay: number[]; parts: number}[] = []
  const chunks: string[] = []
  const parts: Buffer[] = []

  function finishFrame() {
    if (!control) return
    const width = control.readUInt32BE(4), height = control.readUInt32BE(8)
    const x = control.readUInt32BE(12), y = control.readUInt32BE(16)
    expect([control[24], control[25]]).toEqual([0, 0]) // Keep the canvas, replacing each rectangle.
    const rows = inflateSync(Buffer.concat(parts))
    const rowBytes = width * 4 + 1
    expect(rows.length).toBe(rowBytes * height)
    for (let row = 0; row < height; row++) {
      const start = row * rowBytes
      const filter = rows[start]
      if (filter > 1) throw new Error(`Unexpected test filter ${filter}`)
      if (filter === 1) {
        for (let i = start + 5; i < start + rowBytes; i++) rows[i] += rows[i - 4]
      }
      rows.copy(canvas, (y + row) * stride + x * 4, start + 1, start + rowBytes)
    }
    images.push({pixels: Buffer.from(canvas), rect: [x, y, width, height],
      delay: [control.readUInt16BE(20), control.readUInt16BE(22)], parts: parts.length})
    parts.length = 0
  }

  for (let offset = 8; offset < file.length;) {
    const bytes = file.readUInt32BE(offset)
    const type = file.toString('ascii', offset + 4, offset + 8)
    const end = offset + 8 + bytes
    const data = file.subarray(offset + 8, end)
    expect(file.readUInt32BE(end)).toBe(crc32(file.subarray(offset + 4, end)))
    offset = end + 4
    chunks.push(type)
    if (type === 'IHDR') {
      expect([...data.subarray(8)]).toEqual([8, 6, 0, 0, 0])
      stride = data.readUInt32BE(0) * 4
      canvas = Buffer.alloc(stride * data.readUInt32BE(4))
    } else if (type === 'acTL') {
      count = data.readUInt32BE(0)
      expect(data.readUInt32BE(4)).toBe(0)
    } else if (type === 'fcTL') {
      finishFrame()
      expect(data.readUInt32BE(0)).toBe(sequence++)
      control = data
    } else if (type === 'IDAT') {
      expect(images.length).toBe(0)
      parts.push(data)
    } else if (type === 'fdAT') {
      expect(data.readUInt32BE(0)).toBe(sequence++)
      expect(images.length).toBeGreaterThan(0)
      parts.push(data.subarray(4))
    } else if (type === 'IEND') {
      expect(offset).toBe(file.length)
      finishFrame()
    } else throw new Error(`Unexpected PNG chunk ${type}`)
  }
  expect(images.length).toBe(count)
  return {images, chunks}
}

test('APNG decodes to the original RGBA bytes from an unaligned reusable render buffer', async () => {
  await withOutput(async path => {
    const width = 7, height = 5
    const first = Buffer.from(Array.from({length: width * height * 4}, (_, i) => (i * 29) & 255))
    const changed = Buffer.from(first)
    changed.set([77, 99, 222, 0], (2 * width + 3) * 4)
    changed.set([5, 10, 15, 128], (3 * width + 5) * 4)
    const transparentRgbChanged = Buffer.from(changed)
    transparentRgbChanged[(2 * width + 3) * 4] = 4
    const expected = [first, changed, transparentRgbChanged, transparentRgbChanged, first]
    const scratch = new Uint8Array(first.length + 2).subarray(1, -1)
    const calls: number[] = []
    await writeApng(path, width, height, 24, expected.length, frame => {
      calls.push(frame)
      scratch.set(expected[frame])
      return scratch
    })
    expect(calls).toEqual([0, 1, 2, 3, 4])
    expect([...scratch]).toEqual([...first])
    const {images, chunks} = decodeApng(await readFile(path))
    expect(chunks).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND'])
    expect(images.map(frame => frame.rect)).toEqual([[0, 0, 7, 5], [3, 2, 3, 2], [3, 2, 1, 1], [0, 0, 1, 1], [3, 2, 3, 2]])
    for (const [i, frame] of images.entries()) {
      expect(frame.pixels.equals(expected[i])).toBe(true)
      expect(frame.delay).toEqual([1, 24])
    }
  })
})

test('APNG decodes across multiple IDAT and fdAT chunks and preserves fractional frame timing', async () => {
  await withOutput(async path => {
    const width = 640, height = 480, fps = 30000 / 1001
    const first = Buffer.alloc(width * height * 4)
    let seed = 0x12345678
    for (let i = 0; i < first.length; i++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      first[i] = seed & 255
    }
    const second = first.map(byte => byte ^ 0xff)
    const expected = [first, second]
    await writeApng(path, width, height, fps, expected.length, frame => expected[frame])
    const {images} = decodeApng(await readFile(path))
    for (const [i, frame] of images.entries()) {
      expect(frame.parts).toBeGreaterThan(1)
      expect(frame.pixels.equals(expected[i])).toBe(true)
      expect(frame.rect).toEqual([0, 0, width, height])
      expect(Math.abs(frame.delay[0] / frame.delay[1] - 1 / fps)).toBeLessThan(0.00001)
    }
  })
})

test('APNG includes a single rendered frame as its default PNG image', async () => {
  await withOutput(async path => {
    const pixel = Buffer.from([192, 66, 7, 0])
    await writeApng(path, 1, 1, 30, 1, () => pixel)
    const {images, chunks} = decodeApng(await readFile(path))
    expect(chunks).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'IEND'])
    expect(images).toEqual([{pixels: pixel, rect: [0, 0, 1, 1], delay: [1, 30], parts: 1}])
  })
})

test('APNG validates settings and removes partial output without overwriting existing files', async () => {
  await withOutput(async path => {
    const pixel = Uint8Array.of(66, 22, 11, 180)
    const render = () => pixel
    await expect(writeApng(path, 0, 1, 30, 1, render)).rejects.toThrow('dimensions')
    await expect(writeApng(path, 1, 1, NaN, 1, render)).rejects.toThrow('frame rate')
    await expect(writeApng(path, 1, 1, 30, 0, render)).rejects.toThrow('frame count')
    await expect(writeApng(path, 1, 1, 30, 2, i => i === 0 ? pixel : pixel.subarray(1))).rejects.toThrow('frame 1')
    await expect(readFile(path)).rejects.toMatchObject({code: 'ENOENT'})
    await expect(writeApng(path, 1, 1, 30, 1, () => { throw Error('render failed') })).rejects.toThrow('render failed')
    await expect(readFile(path)).rejects.toMatchObject({code: 'ENOENT'})
    await writeFile(path, 'existing', {flag: 'wx'})
    await expect(writeApng(path, 1, 1, 30, 1, () => { throw Error('unexpected render') })).rejects.toMatchObject({code: 'EEXIST'})
    expect(await readFile(path, 'utf8')).toBe('existing')
  })
})
