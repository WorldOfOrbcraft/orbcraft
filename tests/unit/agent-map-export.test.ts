import {expect, test} from 'bun:test'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {prepareMap} from '../../src/agent/map'
import {writeAssets} from '../../src/agent/output'

test('map PNG preserves odd viewport dimensions and label diagnostics',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'orb-map-png-'))
  try {
    const map=await prepareMap({width:321,height:165,points:[{id:'port',at:[0,0],label:'港'}]})
    const path=join(dir,'map.png')
    const info = await map.write('png',path)
    expect(info).toMatchObject({textRuns:1})
    expect(info?.missingGlyphs === 0 || info?.missingGlyphs === 1).toBe(true)
    const bytes=await readFile(path)
    expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([321,165])
  } finally {await rm(dir,{recursive:true,force:true})}
})

test('map PDF exports the projected viewport, clipped routes, places and selectable labels', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbcraft-map-'))
  try {
    const map = await prepareMap({
      projection: 'orthographic', longitude: 30, width: 320, height: 200, zoom: 1,
      points: [{id: 'front', at: [30, 0], label: 'Center 北'}, {id: 'back', at: [-150, 0], label: 'Hidden'}],
      lines: [
        {id: 'front-route', points: [[30, 0], [45, 10]]},
        {id: 'back-route', points: [[-150, 0], [-135, 10]]},
      ],
    })
    expect(map.files.pdf).toBe('map.pdf')
    expect(map.probe([30, 0]).pixel).toEqual([160, 100])
    const path = join(dir, 'map.pdf')
    expect(await map.write('pdf', path)).toEqual({textRuns: 1, missingGlyphs: 1, font: 'Helvetica'})
    const pdf = await readFile(path, 'latin1')
    expect(pdf.startsWith('%PDF-1.7\n')).toBe(true)
    expect(pdf).toContain('/MediaBox [0 0 320 200]')
    expect(pdf).toContain('/Count 1')
    expect(pdf).not.toContain('/Subtype /Image')
    const stream = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(pdf)!
    const start = stream.index + stream[0].length
    const ops = inflateSync(Buffer.from(pdf.slice(start, start + Number(stream[1])), 'latin1')).toString()
    const routeEnd = map.probe([45, 10]).pixel as [number, number]
    const end = routeEnd.map(value => Math.round(value * 100) / 100).join(' ')
    expect(ops).toContain('1 0 0 -1 0 200 cm')
    expect(ops).toContain('1.75 w\n1 j\n1 J\n160 100 m\n' + end + ' l\nS')
    expect(ops).toContain('1.25 w\n0 j\n0 J\n163.5 100 m')
    expect(ops).toContain('(Center ?) Tj')
    expect(ops).not.toContain('Hidden')

    const output = await writeAssets(dir, map, 1, 'export', ['svg', 'pdf', 'geojson'])
    expect(output.files).toEqual(['map.svg', 'map.pdf', 'features.geojson'])
    expect(await readFile(join(dir, 'export', 'map.pdf'), 'latin1')).toBe(pdf)
    const manifest = JSON.parse(await readFile(join(dir, 'export', 'manifest.json'), 'utf8'))
    expect(manifest.files[1]).toMatchObject({format: 'pdf', file: 'map.pdf', textRuns: 1, missingGlyphs: 1})
    await expect(map.write('pdf', path)).rejects.toMatchObject({code: 'EEXIST'})
    expect(await readFile(path, 'latin1')).toBe(pdf)
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
})
