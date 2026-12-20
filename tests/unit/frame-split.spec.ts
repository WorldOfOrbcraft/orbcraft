import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'

// The formulas by which the view culling knows a map are registered one map at a time (docs/cull-split.md): a site
// bundles those of the maps it makes, and a map whose frame is not registered is culled without it, d3 drawing the same.
const root = fileURLToPath(new URL('../../', import.meta.url))
const source = (path: string) => JSON.stringify(pathToFileURL(join(root, path)).href)
// A path for Bun.build, which takes no file URLs.
const file = (path: string) => JSON.stringify(join(root, path).replaceAll('\\', '/'))

// Each case in a fresh process: the frames registered are global, and other test files register all thirteen.
function fresh(code: string, env = {}) {
  const text = `import * as core from ${source('src/core/projection.ts')}\nimport * as frames from ${source('src/core/frames.ts')}\n` +
    `import * as catalogue from ${source('src/projections/index.ts')}\nimport {sphereView} from ${source('src/overlays/caps.ts')}\n` +
    `import * as d3 from 'd3-geo'\nimport * as d3p from 'd3-geo-projection'\n` +
    `const out = []\nconst framed = p => p.translate([400, 250]).clipExtent([[0, 0], [800, 500]])\n${code}\nconsole.log(JSON.stringify(out))\n`
  // Inside the checkout, so that d3 resolves as it does for the sources.
  mkdirSync(join(root, '.local'), {recursive: true})
  const work = mkdtempSync(join(root, '.local', 'frames-')), file = join(work, 'case.mjs')
  try {
    writeFileSync(file, text)
    const run = Bun.spawnSync([process.execPath, file], {cwd: root, env: {...process.env, ...env}})
    if (run.exitCode !== 0) throw Error(run.stderr.toString())
    return JSON.parse(run.stdout.toString())
  } finally {rmSync(work, {recursive: true, force: true})}
}

describe('frames are registered one map at a time', () => {
  test('none at first: a d3 map is culled without its formula', () => {
    expect(fresh(`
      out.push(frames.registeredProjectionFrames().length)
      out.push(sphereView(framed(d3.geoEqualEarth().scale(900)))?.frame ?? null)`)).toEqual([0, null])
  })
  test('createProjection registers the frame of the map it makes, and that map only', () => {
    expect(fresh(`
      core.createProjection('equal-earth', {longitude: 10, latitude: 20, zoom: 2}, {width: 800, height: 500})
      out.push(frames.registeredProjectionFrames().map(f => f === frames.equalEarthFrame))
      out.push(sphereView(framed(d3.geoEqualEarth().rotate([-30, 0]).scale(900))).frame.raw === d3.geoEqualEarthRaw)
      out.push(sphereView(framed(d3.geoNaturalEarth1().scale(900)))?.frame ?? null)
      core.createProjection('orthographic', {longitude: 10, latitude: 20, zoom: 2}, {width: 800, height: 500})
      core.createProjection('orthographic', {longitude: 50, latitude: 20, zoom: 3}, {width: 800, height: 500})
      out.push(frames.registeredProjectionFrames().length, sphereView(framed(d3.geoOrthographic().scale(900))).frame.cylindrical)`))
      .toEqual([[true], true, null, 2, false])
  })
  test('registerProjection and registerExtendedProjections register the frames of the definitions that have one', () => {
    expect(fresh(`
      catalogue.registerExtendedProjections(['mollweide', 'winkel-tripel', 'gnomonic'])
      out.push(frames.registeredProjectionFrames().map(f => [f.shape, f === catalogue.mollweideFrame || f === catalogue.gnomonicFrame || f === catalogue.winkelTripelFrame]))
      out.push(sphereView(framed(d3p.geoMollweide().scale(900))).frame.cylindrical, sphereView(framed(d3p.geoWinkel3().scale(900))).frame.monotone, sphereView(framed(d3p.geoAitoff().scale(900)))?.frame ?? null)
      catalogue.registerExtendedProjections()
      out.push(frames.registeredProjectionFrames().length)
      out.push(catalogue.projectionCatalog.filter(d => d.frame).map(d => d.id))`))
      .toEqual([[['azimuthal', true], ['pseudocylindrical', true], ['monotone', true]], true, true, null, 60,
        ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth', 'azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic',
          'conic-conformal', 'conic-equal-area', 'conic-equidistant', 'transverse-mercator', 'miller', 'mollweide', 'robinson', 'winkel-tripel',
          // 0.18.0 (#9): the pseudocylindrical maps of the catalogue that had none, the new ones and the four cut into lobes.
          'eckert-1', 'eckert-2', 'eckert-3', 'eckert-4', 'eckert-5', 'eckert-6', 'sinusoidal', 'wagner-4', 'wagner-6', 'kavrayskiy-7', 'natural-earth-2',
          'patterson', 'times', 'craster-parabolic', 'boggs-eumorphic', 'foucaut', 'mt-flat-polar-parabolic', 'mt-flat-polar-quartic', 'mt-flat-polar-sinusoidal',
          'nell-hammer', 'baker', 'bromley', 'fahey', 'homolosine', 'interrupted-homolosine', 'interrupted-mollweide', 'interrupted-boggs', 'interrupted-sinusoidal',
          // 0.25.0 (lib-view): the three star maps read their bounds by cells (gridReading).
          'berghaus', 'peirce-quincuncial', 'gringorten-quincuncial',
          // 0.49: the separable pseudocylindrical maps of projections/separable and Gall's isographic.
          'wagner-1', 'wagner-2', 'wagner-3', 'putnins-p2', 'putnins-p3', 'putnins-p3p', 'putnins-p4p', 'putnins-p5', 'putnins-p5p', 'putnins-p6',
          'putnins-p6p', 'werenskiold-1', 'kavrayskiy-5', 'quartic-authalic', 'mcbryde-thomas-sine', 'winkel-1', 'gall-isographic']])
  })
  test('/projections/<id> of the conic maps and transverse Mercator: register() registers a frame that reads its own bounds, and createProjection then knows the map (0.15.5)', () => {
    const ids = ['conic-conformal', 'conic-equal-area', 'conic-equidistant', 'transverse-mercator']
    const urls = Object.fromEntries(ids.map(id => [id, JSON.parse(source(`src/projections/by-id/${id}.ts`))]))
    expect(fresh(`
      const ids = ${JSON.stringify(ids)}, urls = ${JSON.stringify(urls)}
      for (const id of ids) {
        const entry = await import(urls[id])
        const before = frames.registeredProjectionFrames().length
        entry.register(); entry.register()
        const after = frames.registeredProjectionFrames(), frame = entry.definition.frame
        const made = core.createProjection(id, {longitude: 30, latitude: 40, zoom: 3}, {width: 800, height: 500})
        const view = sphereView(made)
        // The culling takes the formula the frame reads for the projection, with its parallels and its turn.
        out.push([id, after.length - before, after.includes(frame), frame.shape, typeof frame.read, frame === catalogue[id.replace(/-(.)/g, (_, c) => c.toUpperCase()) + 'Frame'],
          !!view?.frame?.reading, view?.frame?.raw === frame.read(made)?.raw])
      }`)).toEqual(ids.map(id => [id, 1, true, id === 'transverse-mercator' ? 'transverse' : 'conic', 'function', true, true, true]))
  })
  test('/projections/<id>: register() registers the frame of its map, and createProjection then knows the map', () => {
    const ids = ['stereographic', 'azimuthal-equal-area', 'azimuthal-equidistant', 'gnomonic', 'sinusoidal', 'mollweide', 'eckert-4', 'robinson', 'winkel-tripel']
    const urls = Object.fromEntries([...ids, 'aitoff'].map(id => [id, JSON.parse(source(`src/projections/by-id/${id}.ts`))]))
    expect(fresh(`
      const ids = ${JSON.stringify(ids)}, urls = ${JSON.stringify(urls)}
      // A map without a frame registers none.
      const aitoff = await import(urls['aitoff'])
      aitoff.register()
      out.push(frames.registeredProjectionFrames().length)
      for (const id of ids) {
        const entry = await import(urls[id])
        const before = frames.registeredProjectionFrames().length
        entry.register(); entry.register()
        const after = frames.registeredProjectionFrames()
        // One frame more, the one the definition carries, which is the definition /projections holds.
        const made = core.createProjection(id, {longitude: 30, latitude: 20, zoom: 2}, {width: 800, height: 500})
        const view = sphereView(made)
        out.push([id, after.length - before, after.includes(entry.definition.frame), entry.definition === catalogue.extendedProjections.find(d => d.id === id),
          view?.frame?.raw === entry.definition.frame.raw, view?.frame?.cylindrical === (entry.definition.frame.shape === 'pseudocylindrical'),
          view?.frame?.monotone === (entry.definition.frame.shape === 'monotone')])
      }`)).toEqual([0, ...ids.map(id => [id, 1, true, true, true, true, true])])
  })
  test('a site that makes its d3 maps itself registers their frames, once however often', () => {
    expect(fresh(`
      frames.registerProjectionFrame(catalogue.robinsonFrame, catalogue.robinsonFrame, frames.orthographicFrame)
      frames.registerProjectionFrame(catalogue.robinsonFrame)
      out.push(frames.registeredProjectionFrames().map(f => f.shape))
      out.push(sphereView(framed(d3p.geoRobinson().rotate([100, 0]).scale(900))).frame.cylindrical)`))
      .toEqual([['azimuthal', 'pseudocylindrical'], true])
  })
})

describe('without a frame, d3 draws the same', () => {
  // The corpus of the thirteen maps with nothing registered: the culling falls back on the clip circle and the cap of
  // the rectangle, and gives d3 more.
  test('seeded views of the thirteen maps and round the poles, no frame registered', () => {
    const stats = fresh(`
      const {runCorpus, runPolarCorpus} = await import(${source('tests/unit/frame-corpus.ts')})
      out.push(frames.registeredProjectionFrames().length)
      out.push(runCorpus({views: 260, seed: 5, meridians: 0.3, crowd: 0.3}))
      out.push(runPolarCorpus({views: 200, seed: 5, sharpness: 0.3, meridians: 0.2}))`, {FRAMELESS: '1'})
    expect(stats[0]).toBe(0)
    expect([stats[1].wrong, stats[1].framed, stats[2].wrong]).toEqual([0, 0, 0])
    expect(stats[1].lines + stats[1].polygons).toBeGreaterThan(2500)
  }, 60000)
})

describe('a bundle carries the formulas of the frames it registers', () => {
  // The formulas of the library's own frames, by constants of theirs that survive minification.
  const marks = {robinson: '1.593415793900743', mollweide: '.9003163161571062', eckert4: '.42223820031577125'}
  async function bundle(code: string) {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-frames-')), file = join(work, 'probe.mjs')
    try {
      writeFileSync(file, code)
      const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: ['d3-geo', 'd3-geo-projection']})
      return (await Promise.all(result.outputs.map(output => output.text()))).join('')
    } finally {rmSync(work, {recursive: true, force: true})}
  }
  test('drawRegions with Equal Earth and orthographic frames carries no other formula', async () => {
    const code = await bundle(`import {drawRegions} from ${file('src/overlays/index.ts')}\nimport {registerProjectionFrame, equalEarthFrame, orthographicFrame} from ${file('src/index.ts')}\n` +
      `registerProjectionFrame(equalEarthFrame, orthographicFrame)\nexport {drawRegions}\n`)
    for (const mark of Object.values(marks)) expect(code).not.toContain(mark)
    // Two frames and no other (Bun keeps the names of unused imports from an external module, not what used them).
    expect(code.match(/{shape:[^,{}]+,raw:/g)?.length).toBe(2)
  })
  test('the fourteen frames registered carry them all', async () => {
    const code = await bundle(`import {drawRegions} from ${file('src/overlays/index.ts')}\nimport * as frames from ${file('src/projections/frames.ts')}\n` +
      `import {registerProjectionFrame, equalEarthFrame, orthographicFrame, mercatorFrame, equirectangularFrame, naturalEarthFrame} from ${file('src/index.ts')}\n` +
      `registerProjectionFrame(equalEarthFrame, orthographicFrame, mercatorFrame, equirectangularFrame, naturalEarthFrame, ...Object.values(frames))\nexport {drawRegions}\n`)
    for (const mark of Object.values(marks)) expect(code).toContain(mark)
    // Fourteen frames written out, and since 0.15.5 the conic family (one place for three frames) and transverse Mercator;
    // since 0.18.0 the 23 pseudocylindrical frames of #9 and interruptedFrame (one place for the four interrupted maps);
    // since 0.49 the 17 frames of the separable pseudocylindrical maps and Gall's isographic.
    expect(code.match(/{shape:[^,{}]+,raw:/g)?.length).toBe(57)
    const alone = await bundle(`export {drawRegions} from ${file('src/overlays/index.ts')}\n`)
    expect(gzipSync(code).length - gzipSync(alone).length).toBeGreaterThan(500)
  })
})

// The catalogue's frames are the ones the definitions carry.
test('every definition with a frame is the map of that frame', async () => {
  const {projectionCatalog} = await import('../../src/projections/index.ts')
  const {sphereView} = await import('../../src/overlays/caps.ts')
  const {registerProjectionFrame} = await import('../../src/core/frames.ts')
  for (const definition of projectionCatalog.filter(d => d.frame)) {
    registerProjectionFrame(definition.frame!)
    const projection = definition.create().rotate([-20, -10]).scale(700).translate([400, 250]).clipExtent([[0, 0], [800, 500]]), frame = sphereView(projection)?.frame
    // A frame that reads its own bounds (the conic maps, transverse Mercator) gives the formula of the projection.
    const raw = definition.frame!.read ? definition.frame!.read(projection)?.raw : definition.frame!.raw
    expect([definition.id, !!raw && frame?.raw === raw, frame?.cylindrical]).toEqual([definition.id, true, definition.frame!.shape === 'pseudocylindrical'])
  }
})
