import {afterAll, expect, test} from 'bun:test'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRunCache, runProduction, RunFault, validateRunRecipe} from '../../src/production/run'
import {readGlb} from '../../src/production/gltf'

const root = mkdtempSync(join(tmpdir(), 'orbcraft-run-'))
const proofRoot=mkdtempSync(join(tmpdir(),'orbcraft-pdf-proof-'))
afterAll(()=>rmSync(proofRoot,{recursive:true,force:true}))
afterAll(() => rmSync(root, {recursive: true, force: true}))

const rig = (longitude: number) => ({start: {longitude: 0, latitude: 10, fill: .7}, segments: [
  {kind: 'orbit', seconds: 1, degrees: 40, easing: 'ease-in-out'}, {kind: 'fly-to', seconds: 1, longitude, latitude: -20, fill: .8}]})
const recipe = (longitude = 120) => ({format: 'orbcraft-run/1', name: 'a',
  scene: {segments: 48, seed: 11, width: 96, height: 72, fps: 6, camera: 'rig', rig: rig(longitude)},
  variants: [{id: 'ice', patch: {palette: 'ice'}}, {id: 'basalt', patch: {palette: 'basalt'}}],
  map: {title: 'Test', points: [{id: 'p', at: [10, 20], label: 'Alder'}]},
  snapshot: {timeS: 0, frame: 'test', data: 'illustrative', bodies: [{id: 'a', positionM: [0, 0, 0], radiusM: 1}, {id: 'b', positionM: [10, 0, 0], radiusM: .5}]},
  outputs: [{format: 'png'}, {format: 'frames', ffmpeg: 'never'}, {format: 'poster', widthMm: 80, heightMm: 50, dpi: 72},
    {format: 'tiles', widthMm: 200, heightMm: 120, dpi: 72, tile: 256, overlap: 4}, {format: 'map-svg', paper: 'a5', reliefDpi: 40},
    {format: 'map-pdf', paper: 'a5', reliefDpi: 40}, {format: 'gltf', mode: 'texture'}, {format: 'snapshot', unitM: 1}]})

test('print-safe PDF transforms relief exactly once', async () => {
  const {prepare}=await import('../../src/production/scene')
  const {vectorPdf}=await import('../../src/production/pdf')
  const {mapDocument}=await import('../../src/production/mapDocument')
  const {deflateSync}=await import('node:zlib')
  const scene={segments:48,seed:11,width:96,height:72},page={paper:'a5' as const,reliefDpi:40}
  await runProduction({format:'orbcraft-run/1',name:'proof',scene,variants:[{id:'v',patch:{}}],
    outputs:[{format:'map-pdf',...page,colour:'print-safe'}]},{directory:proofRoot})
  const bytes=readFileSync(join(proofRoot,'proof/v/map-pdf.pdf'))
  for(const colour of ['srgb','print-safe'] as const){
    const doc=mapDocument(prepare(scene),{...page,colour}).doc
    const pdf=vectorPdf(doc,{deflate:b=>deflateSync(b,{level:9}),colour:'print-safe'})
    expect(bytes.equals(pdf.bytes)).toBe(colour==='srgb')
  }
})

test('two runs of one recipe produce the same output hash', async () => {
  const cache = createRunCache()
  const a = await runProduction(recipe(), {directory: root, cache})
  const b = await runProduction(recipe(), {directory: root, name: 'b'})
  expect(a.format).toBe('orbcraft-run-manifest/1')
  expect(a.outputHash).toMatch(/^[0-9a-f]{64}$/)
  expect(b.outputHash).toBe(a.outputHash)
  expect(b.recipeHash).toBe(a.recipeHash)
  expect(a.variants.map(v => v.id)).toEqual(['ice', 'basalt'])
  expect(a.totals.files).toBe(b.totals.files)
  // Frames: 2 s at 6 fps.
  const frames = a.variants[0].outputs.find(o => o.format === 'frames')!
  expect(frames.units).toEqual({rendered: 12, reused: 0})
  expect((frames.details!.encode as {ran: boolean; argv: string[]}).ran).toBe(false)
  expect((frames.details!.encode as {argv: string[]}).argv).toContain('+bitexact')
  const manifest = JSON.parse(readFileSync(join(root, 'a', 'run.json'), 'utf8'))
  expect(manifest.outputHash).toBe(a.outputHash)
  const glb = readGlb(readFileSync(join(root, 'a', 'ice', 'gltf.glb')))
  expect(glb.json.extras.mode).toBe('texture')
  const pdf = readFileSync(join(root, 'a', 'basalt', 'map-pdf.pdf')).toString('latin1')
  expect(pdf.startsWith('%PDF-1.7')).toBe(true)
  expect(readFileSync(join(root, 'a', 'ice', 'map-svg.svg'), 'utf8')).toContain('>Alder</text>')
})

test('an edited rig re-renders only frames whose inputs changed', async () => {
  const c = await runProduction({...recipe(150), name: 'c'}, {directory: root, reuse: 'a'})
  for (const variant of c.variants) {
    const by = Object.fromEntries(variant.outputs.map(o => [o.id, o]))
    for (const id of ['poster', 'tiles', 'map-svg', 'map-pdf', 'gltf', 'snapshot']) expect(by[id].reused).toBe('all')
    // The first segment is unchanged: the orbit second and the landing start reuse.
    expect(by.frames.reused).toBe('partial')
    expect(by.frames.units!.reused).toBeGreaterThanOrEqual(6)
    expect(by.frames.units!.rendered).toBeGreaterThan(0)
    expect(by.png.reused).toBe('all')
  }
  // A changed rig still reproduces: a fresh run of the edited recipe matches the incremental one.
  const d = await runProduction({...recipe(150), name: 'd'}, {directory: root})
  expect(d.outputHash).toBe(c.outputHash)
  expect(c.totals.reused).toBeGreaterThan(0)
})

test('runs refuse to overwrite, clean up on failure and reject unknown options', async () => {
  await expect(runProduction(recipe(), {directory: root})).rejects.toMatchObject({code: 'output_exists'})
  await expect(runProduction({...recipe(), name: 'e'}, {directory: root, reuse: 'missing'})).rejects.toMatchObject({code: 'no_run'})
  const bad = {...recipe(), name: 'f', snapshot: {timeS: 0, frame: 'x', data: 'illustrative'}}
  await expect(runProduction(bad, {directory: root})).rejects.toBeInstanceOf(RunFault)
  expect(existsSync(join(root, 'f'))).toBe(false)
  expect(() => validateRunRecipe({...recipe(), outputs: [{format: 'png', dpi: 300}]})).toThrow('png does not take dpi')
  expect(() => validateRunRecipe({...recipe(), outputs: [{format: 'map-pdf', font: 'C:/Windows/Fonts/arial.ttf'}]})).toThrow('Invalid map-pdf font')
  expect(() => validateRunRecipe({...recipe(), outputs: [{format: 'poster'}]})).toThrow('paper or widthMm')
  await expect(runProduction({...recipe(), name: 'h', outputs: [{format: 'png', dpi: 1}]}, {directory: root})).rejects.toMatchObject({code: 'invalid_input'})
  await expect(runProduction({...recipe(), name: 'h', variants: [{id: 'x', patch: {segments: 'many'}}]}, {directory: root})).rejects.toMatchObject({code: 'invalid_input'})
  await expect(runProduction({...recipe(), name: 'g', outputs: [{format: 'map-pdf', font: 'serif'}]}, {directory: root})).rejects.toMatchObject({code: 'invalid_input'})
  expect(readdirSync(root).sort()).toEqual(['a', 'b', 'c', 'd'])
})

test('a sweep expands to the cartesian product and the base scene fills a missing scene', async () => {
  const run = {format: 'orbcraft-run/1', name: 's', sweep: {seed: [1, 2], palette: ['ice', 'basalt']}, outputs: [{format: 'png'}]}
  const m = await runProduction(run, {directory: root, base: {segments: 32, width: 48, height: 36}})
  expect(m.variants.map(v => [v.id, v.scene.seed, v.scene.palette])).toEqual([['v0', 1, 'ice'], ['v1', 1, 'basalt'], ['v2', 2, 'ice'], ['v3', 2, 'basalt']])
  rmSync(join(root, 's'), {recursive: true})
})
