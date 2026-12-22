import {expect, test} from 'bun:test'
import {access, mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepareMap} from '../../src/agent/map'
import {coreProjectionIds} from '../../src/core/projectionIds'
import {decodePng, type RgbaImage} from '../../src/site/baseline'

function pixel(image: RgbaImage, x: number, y: number) {
  const i = 4 * (Math.floor(x) + Math.floor(y) * image.width)
  return [...image.data.subarray(i, i + 4)]
}

function colorCount(image: RgbaImage, predicate: (r: number, g: number, b: number) => boolean, bounds = [0, 0, image.width, image.height]) {
  let count = 0
  for (let y = bounds[1]; y < bounds[3]; y++) for (let x = bounds[0]; x < bounds[2]; x++) {
    const i = 4 * (x + y * image.width)
    if (predicate(image.data[i], image.data[i + 1], image.data[i + 2])) count++
  }
  return count
}

test('map PNG exports and decodes with an empty PATH', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orb-map-native-'))
  const oldPath = process.env.PATH
  try {
    process.env.PATH = ''
    const map = await prepareMap({
      projection: 'orthographic', width: 321, height: 201,
      points: [
        {id: 'center', at: [0, 0], label: 'Zürich'},
        {id: 'hidden', at: [180, 0], label: 'Hidden'},
        {id: 'absent', at: [30, 25], label: '\u{10fffd}'},
      ],
      lines: [{id: 'cross', points: [[-60, -20], [60, -20]]}],
    })
    const path = join(root, 'map.png')
    expect(await map.write('png', path)).toMatchObject({textRuns: 2, textLayout: 'unicode-code-point'})
    const bytes = await readFile(path)
    const image = decodePng(bytes)
    expect([image.width, image.height]).toEqual([321, 201])
    expect(pixel(image, 0, 0)).toEqual([241, 245, 249, 255])
    expect(pixel(image, 160, 100)).toEqual([180, 83, 9, 255])
    expect(colorCount(image, (r, g, b) => r === 255 && g === 255 && b === 255)).toBeGreaterThan(10_000)
    expect(colorCount(image, (r, g, b) => r >= 203 && r < 255 && g > r && b > g)).toBeGreaterThan(100)
    expect(colorCount(image, (r, g, b) => r >= 148 && r < 203 && g > r && b > g)).toBeGreaterThan(50)
    expect(colorCount(image, (r, g, b) => r === 29 && g === 78 && b === 216)).toBeGreaterThan(40)
    expect(colorCount(image, (r, g, b) => r < 115 && g < 115 && b < 115)).toBeGreaterThan(30)
    const repeat = join(root, 'repeat.png')
    await map.write('png', repeat)
    expect(await readFile(repeat)).toEqual(bytes)
    await expect(map.write('png', path)).rejects.toThrow()
  } finally {
    if (oldPath === undefined) delete process.env.PATH
    else process.env.PATH = oldPath
    await rm(root, {recursive: true, force: true})
  }
})

test('route antialiasing honors clipping at the antimeridian', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orb-map-seam-'))
  try {
    const map = await prepareMap({
      projection: 'equirectangular', width: 321, height: 201,
      lines: [{id: 'seam', points: [[165, 0], [-165, 0]]}],
    })
    const path = join(root, 'map.png')
    await map.write('png', path)
    const image = decodePng(await readFile(path))
    const route = (r: number, g: number, b: number) => r < 150 && g > r && b > 210
    expect(colorCount(image, route, [0, 96, 40, 106])).toBeGreaterThan(10)
    expect(colorCount(image, route, [281, 96, 321, 106])).toBeGreaterThan(10)
    expect(colorCount(image, route, [40, 96, 281, 106])).toBe(0)
    expect(colorCount(image, (r, g, b) => r > 29 && r < 203 && g > 78 && b > 210)).toBeGreaterThan(0)
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})

test('all five projections fill the ocean on a tightly cropped map', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orb-map-crop-'))
  try {
    for (const projection of coreProjectionIds) {
      const map = await prepareMap({projection, longitude: 180, latitude: 83, zoom: 14, width: 65, height: 65})
      const path = join(root, projection + '.png')
      await map.write('png', path)
      const image = decodePng(await readFile(path))
      expect([image.width, image.height]).toEqual([65, 65])
      expect(colorCount(image, (r, g, b) => r === 255 && g === 255 && b === 255)).toBeGreaterThan(2000)
    }
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})

test('CJK label pixels follow distinct glyph outlines when Windows YaHei is installed', async () => {
  if (process.platform !== 'win32') return
  try {
    await access(join(process.env.WINDIR ?? 'C:/Windows', 'Fonts', 'msyh.ttc'))
  } catch {return}
  const root = await mkdtemp(join(tmpdir(), 'orb-map-cjk-'))
  try {
    const images = []
    for (const [i, text] of ['東京', '上海', '\u{10fffd}'].entries()) {
      const map = await prepareMap({width: 321, height: 201, points: [{id: 'place', at: [0, 0], label: text}]})
      const path = join(root, i + '.png')
      expect(await map.write('png', path)).toMatchObject({textRuns: 1, missingGlyphs: i === 2 ? 1 : 0})
      images.push(decodePng(await readFile(path)).data)
    }
    expect(images[0]).not.toEqual(images[1])
    expect(images[0]).not.toEqual(images[2])
    expect(images[1]).not.toEqual(images[2])
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})
