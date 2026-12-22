import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {access, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, expect} from '@playwright/test'
import {build, preview} from 'vite'
import {freePort} from '../../src/site/ports'

test('packed core and explicitly installed iTowns host', async ({page}) => {
  test.setTimeout(300_000)
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-consumer-'))
  const bun = (cwd: string, ...args: string[]) => execFileSync(process.execPath, args, {cwd, encoding: 'utf8'})
  let server
  try {
    bun(process.cwd(), 'pm', 'pack', ...(process.env.ORBCRAFT_TEST_PREPACK ? [] : ['--ignore-scripts']), '--destination', root)
    const archives = (await readdir(root)).filter(name => name.endsWith('.tgz'))
    assert.equal(archives.length, 1)
    const host: {private: boolean; type: string; dependencies: Record<string, string>} = {private: true, type: 'module', dependencies: {'@dajiaohuang/orbcraft': 'file:./' + archives[0]}}
    const install = async () => {
      await writeFile(join(root, 'package.json'), JSON.stringify(host))
      bun(root, 'install')
    }
    await install()
    const packageDir = join(root, 'node_modules/@dajiaohuang/orbcraft')
    const agentCli = join(packageDir, 'scripts/agent.mjs')
    const exampleFile = join(packageDir, 'docs/examples/agent-session.jsonl')
    for (const runtime of ['node', process.execPath]) {
      const data = execFileSync(runtime, [agentCli, 'batch', exampleFile], {cwd: root, encoding: 'utf8'})
        .trim().split('\n').map(line => JSON.parse(line))
      assert.ok(data.length > 0 && data.every(reply => reply.ok))
      assert.equal(data.at(-1).scene.seed, 31)
    }
    const pkg: {exports: Record<string, {types: string; import: string}>} = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
    // Compare against the source inventory so a missing packaged entry cannot silently escape.
    const ids = (await readdir('src/projections/by-id')).filter(file => file.endsWith('.ts')).map(file => file.slice(0, -3))
    // `./styles/*` (0.27.0) is a folder of CSS files: a string, checked below.
    for (const [name, target] of Object.entries(pkg.exports).filter(([name]) => name !== './styles/*')) for (const id of name.includes('*') ? ids : ['']) {
      await access(join(packageDir, target.types.replace('*', id)))
      await access(join(packageDir, target.import.replace('*', id)))
    }
    // The style sheets (0.27.0): `./styles/*` maps to `dist/styles/*`, which `sideEffects: ["*.css"]` keeps when a site imports them.
    expect(pkg.exports['./styles/*']).toBe('./dist/styles/*')
    for (const file of ['tokens', 'base', 'components', 'themes/parchment', 'themes/dark-scientific', 'themes/dark-terrain', 'themes/star-chart', 'themes/print']) await access(join(packageDir, 'dist/styles', file + '.css'))
    for (const dep of ['react', 'three', 'itowns', '3d-tiles-renderer', 'geotiff', 'd3-geo-projection', 'diff', 'pmtiles', 'three-globe', 'procedural-planets']) {
      await assert.rejects(access(join(root, 'node_modules', dep)), {code: 'ENOENT'})
    }
    // Every entry is imported below in Node and Bun, each once the host has the peers it needs; a new
    // entry has to be placed in one of these lists.
    const bare = [
      'data/source-link',
      
      'paleo/navigation', 'paleo/atlas', 'paleo/worker', 'paleo/explorer', 'production/relief-svg',
      
      'terrain/cell-window', 'terrain/epochs', 'terrain/basins',
      
      'data/hydro-tiles',
      
      'data/units', 'data/cog', 'data/quantized-mesh', 'data/rgb-dem', 'data/network', 'data/tile-queue', 'data/tile-store',
      'terrain/missing', 'terrain/streaming', 'terrain/stream-sources',
      
      'simulation/impact-camera',
      
      'simulation/impact-rock', 'solar/catalog', 'solar/surface',
      
      'geodesy/earth-lighting',
      
      'core', 'geometry/convex', 'core/random',
      
      'data/image-window',
      
      'production/orbit-svg', 'production/planet-svg', 'simulation/impact-overlay', 'simulation/impact-sound', 'simulation/impact-motion', 'simulation/coastal-wave', 'simulation/impact-effects', 'simulation/impact-climate', 'terrain/spill', 'terrain/cell-bathymetry', 'data/cell-overlap', 'data/relief-window',
      'editor/model', 'content/pack-diff', 'content/timeline',
      'production/capture', 'simulation/orbitalTools', 'simulation/orbitalPatterns', 'simulation/collisions', 'simulation/forces', 'content/hexAssembly', 'editor/history', 'gpu/eclipse-map', 'gpu/planet-discs', 'gpu/realism', 'gpu/surface-tiles', 'view/navigation', 'geodesy/gravity', 'simulation/force-overlay',
      'integrations', 'data/geotiff', 'simulation/solvers', 'terrain/shade', 'graph', 'graph/kernel', 'native', 'simulation/worker', 'terrain/grid', 'terrain/value-noise', 'terrain/fast-inverse', 'terrain/martini', 'view', 'view/interact', 'overlays/pick', 'overlays/cloud', 'themes', 'content/hex', 'canvas', 'terrain', 'overlays', 'adapters', 'editor', 'simulation', 'physics', 'physics/tide', 'physics/radiative-cooling', 'physics/shock-plume', 'physics/relativity', 'physics/entry', 'physics/blast', 'physics/crater', 'physics/ejecta', 'physics/thermal-evolution', 'physics/tidal-heating', 'physics/impact-ocean', 'physics/seismic', 'physics/aerosols', 'physics/energy-balance', 'worlds', 'editor/check',
      'content', 'content/seeds', 'content/days', 'content/frames', 'content/antimeridian', 'content/nearest', 'content/transform', 'content/repair', 'content/union', 'content/model', 'content/placing', 'content/evidence-chunks', 'content/levels', 'content/sphere-surface', 'perf', 'perf/steps', 'data', 'data/bytes', 'data/bytes/standalone', 'data/cache', 'data/persistent', 'data/stream', 'data/xyz', 'data/pmtiles', 'data/mvt', 'data/topojson', 'data/terrain-tiles', 'data/points', 'data/verified', 'data/concurrency', 'data/shards', 'data/shapefile', 'data/contours', 'geometry/planar', 'geometry/simplify', 'content/search-facets', 'content/search-index', 'content/seed-distance',
      'render/worker', 'raster', 'raster/worker', 'server', 'integrations/procedural-native', 'geodesy', 'geodesy/triaxial', 'geodesy/locate', 'geodesy/bodies', 'geodesy/obliquity', 'guides', 'labels', 'bundler', 'site', 'raster/regions', 'packs/stage-atlas', 'packs/bundle-notices',
      // 0.49 (docs/guides/projection-tools.md).
      'projections/row-inverse', 'geodesy/auxiliary', 'geodesy/rhumb', 'geodesy/transverse-mercator', 'geodesy/datum', 'overlays/distortion',
      // 0.50 sites-needs (docs/guides/solar-orbits.md, docs/guides/terrain-data.md).
      'solar/elements', 'solar/systems', 'solar/epochs', 'terrain/shade-async', 'data/decode-worker',
      // 0.51 universe (docs/guides/universe.md).
      'universe', 'universe/camera', 'universe/precision', 'universe/photometry', 'universe/catalog', 'universe/galaxy', 'universe/systems',
      'universe/tiers', 'terrain/cube-sphere', 'gpu/universe',
      'execution-profile',
      'simulation/kepler',
      'simulation/precise-waves',
      'simulation/planet-climate',
      'physics/impact-continuum',
      'physics/impact', 'physics/offline-impact', 'physics/impact-fluid', 'physics/impact-heat', 'physics/impact-stress', 'physics/voxel-impact', 'physics/debris-contacts', 'simulation/shock-field', 'simulation/impact-tracks', 'simulation/impact-replay', 'simulation/impact-mix',
      'gpu', 'gpu/equal-earth', 'gpu/mercator', 'gpu/orthographic', 'gpu/equirectangular', 'gpu/natural-earth', 'gpu/azimuthal-equal-area',
      'gpu/azimuthal-equidistant', 'gpu/stereographic', 'gpu/gnomonic', 'gpu/mollweide',
      'gpu/sinusoidal', 'gpu/wagner-6', 'gpu/kavrayskiy-7', 'gpu/eckert-4', 'gpu/eckert-6', 'gpu/natural-earth-2', 'gpu/hammer',
      'production/webgpu', 'production/webcodecs', 'production/light', 'production/wgpu',
      'integrations/engines', 'integrations/maplibre', 'integrations/cesium', 'integrations/openglobus', 'integrations/itowns', 'integrations/procedural', 'integrations/three-globe',
      'agent', 'production', 'production/node', 'production/gpu', 'production/formats', 'production/worker', 'production/cuda',
      'production/run', 'production/sequence', 'production/poster', 'production/print', 'production/snapshot', 'production/gltf-displacement', 'production/recipe-video']
    const extended = ['projections', 'projections/*', 'projections/catalog']
    const withThree = ['three', 'procedural', 'integrations/three-globe-orbcraft', 'three/planet', 'three/stellar', 'three/geometry', 'three/atmosphere', 'three/universe']
    const withReact = ['react', 'react/hooks', 'react/content', 'react/model', 'react/popup', 'react/ui', 'react/editor', 'react/camera', 'react/shell', 'react/map-ui', 'react/graph', 'three/react', 'react/a11y']
    const withTiles = ['integrations/tiles']
    // Vite resolves even lazy chunks before tree shaking. A bare host must be able to use
    // these public entries without pulling in the optional TIFF and 3D Tiles engines.
    await writeFile(join(root, 'bare.js'), [
      "import {xyzSource} from '@dajiaohuang/orbcraft/data'",
      "import {mountMapLibre} from '@dajiaohuang/orbcraft/integrations'",
      "import {KOPPEN_COLORS} from '@dajiaohuang/orbcraft/simulation/solvers'",
      "import {hillshadeGrid} from '@dajiaohuang/orbcraft/terrain/shade'",
      'globalThis.orbcraft = [xyzSource, mountMapLibre, KOPPEN_COLORS, hillshadeGrid]',
    ].join('\n'))
    await build({root, configFile: false, logLevel: 'error', build: {target: 'esnext',
      outDir: 'dist-bare', rollupOptions: {input: join(root, 'bare.js')}}})
    const bareFiles = await readdir(join(root, 'dist-bare'), {recursive: true})
    expect(bareFiles.filter(name => /compute\.worker|terrain\.worker|hillshadeBinary/.test(name))).toEqual([])
    expect(Object.keys(pkg.exports).filter(name => name !== '.' && name !== './styles/*').map(name => name.slice(2)).sort())
      .toEqual([...bare, ...extended, ...withThree, ...withReact, ...withTiles].sort())
    const importSubpaths = (runtime: string, paths: string[]) => execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e',
      "for (const path of process.argv.slice(1)) await import('@dajiaohuang/orbcraft/' + path)", ...paths], {cwd: root})
    for (const runtime of ['node', 'bun']) {
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `if (Boolean(process.versions.bun) !== ${runtime === 'bun'}) process.exit(1)`])
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e',
        "import {wrapLongitude} from '@dajiaohuang/orbcraft'; if (wrapLongitude(190) !== -170) throw Error('longitude')"], {cwd: root})
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `
        import assert from 'node:assert/strict'
        import {readFileSync} from 'node:fs'
        import {decodeGeoTiff,cogSource} from '@dajiaohuang/orbcraft/data'
        import {createReliefWindow} from '@dajiaohuang/orbcraft/data/relief-window'
        const fixture = name => Uint8Array.from(readFileSync(${JSON.stringify(join(process.cwd(),'tests/fixtures/terrain-formats'))} + '/' + name + '.tif'))
        for (const [name, first] of [['cog-int16-deflate',700], ['bigtiff-uint16-packbits',30000], ['cog-float32-lzw-be',-17.125]]) {
          const decoded = await decodeGeoTiff(fixture(name).buffer,[0,0,1,1])
          assert.equal(decoded.values[0],first)
        }
        const bytes = fixture('cog-int16-deflate')
        const range = {fetch: async (_,options) => {
          const [start,end] = new Headers(options.headers).get('range').slice(6).split('-').map(Number)
          const last = Math.min(end,bytes.length-1)
          return new Response(bytes.slice(start,last+1),{status:206, headers:{'content-range':'bytes '+start+'-'+last+'/'+bytes.length}})
        }}
        const url = 'https://example.test/sample.tif'
        const sampled = await cogSource(url,0,{range}).read({bounds:[10.05,42.15,10.25,42.35],width:3,height:3})
        assert.deepEqual([...sampled.values.slice(0,3)],[700,737,774])
        const relief = createReliefWindow({layers:[{id:'a',source:'fixture',datum:'test',range,
          tiles:()=>[{url,bounds:[10,40,14,42.4]}]}]})
        const window = await relief.load([10,42.1,10.3,42.4],3,3)
        assert.deepEqual([...window.values.slice(0,3)],[700,737,774])
        import {diffuseTerrain} from '@dajiaohuang/orbcraft/simulation'
        const grid = {width: 2, height: 2, bounds: [-1,-1,1,1], values: Float32Array.of(8,0,0,0)}
        assert.deepEqual([...diffuseTerrain(grid, 1, .25).values], [4,2,2,0])
      `], {cwd: root})
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `
        import assert from 'node:assert/strict'
        import {magneticAmr, spectralShift, twoTemperature, plasmaOpacity, THOMSON_CROSS_SECTION_M2,
          createCoupledSpacetime, idealGasEos3D, createSpacetimeGrid, measureStrongFieldConvergence}
          from '@dajiaohuang/orbcraft/physics/relativity'
        const sim = createCoupledSpacetime({
          spacetime: {grid: {nx: 8, halfExtent: 2}, order: 2,
            initialData: {kind: 'flat-flrw', dust: .012, radiation: .025}},
          fluid: {eos: idealGasEos3D(4/3), initialize: () => ({rho:.012,p:.003,v1:0,v2:0,v3:0})},
          radiation: {initialize: () => ({E:.016,fx:0,fy:0,fz:0})},
        })
        sim.step(.001)
        const energy = sim.radiationAt(0,0,0).E
        assert.ok(energy > 0 && energy < .016)
        const levels = [8,16].map(nx => {
          const grid = createSpacetimeGrid({nx,halfExtent:2})
          return {grid,values:new Float64Array(grid.totalPoints).fill(grid.dx ** 2)}
        })
        const domain = {margin:.5,punctures:[],exclusionRadius:0}
        assert.ok(Math.abs(measureStrongFieldConvergence(levels,domain,()=>0).orders[0]-2)<1e-10)
        assert.equal(spectralShift.computeLapseShift(0.5, 1).shiftFactor, 0.5)
        const hydrogen = twoTemperature.speciesDensities(1)
        assert.equal(hydrogen.electronDensityM3, hydrogen.ionDensityM3)
        assert.ok(hydrogen.ionDensityM3 > 0)
        const box = magneticAmr.createAmrBox3D(0, 2, 0, 2, 0, 2)
        assert.ok(magneticAmr.boxContains3D(box, box))
        assert.equal(plasmaOpacity.kleinNishinaTransportCrossSectionM2(0), plasmaOpacity.THOMSON_CROSS_SECTION_M2)
        assert.ok(Math.abs(THOMSON_CROSS_SECTION_M2 / plasmaOpacity.THOMSON_CROSS_SECTION_M2 - 1) < 1e-6)
      `], {cwd: root})
      // 0.47.0: the index builder has a subpath of its own; an index it builds is the one `/content` builds and queries.
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `
        import assert from 'node:assert/strict'
        import {buildSearchIndex, buildSearchIndexAsync} from '@dajiaohuang/orbcraft/content/search-index'
        import * as content from '@dajiaohuang/orbcraft/content'
        const docs = [{ref: 'a', fields: {name: 'Doggerland'}}, {ref: 'b', fields: {name: '白令陆桥', alias: 'Beringia'}}]
        const index = buildSearchIndex(docs)
        assert.deepEqual(index, content.buildSearchIndex(docs))
        assert.deepEqual(await buildSearchIndexAsync(docs), index)
        assert.deepEqual(content.searchContent(index, 'bering').map(hit => hit.ref), ['b'])
        assert.deepEqual(content.searchContent(index, '陆桥').map(hit => hit.ref), ['b'])
      `], {cwd: root})
      importSubpaths(runtime, bare.flatMap(path => path.includes('*') ? ids.map(id => path.replace('*', id)) : [path]))
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `
        import assert from 'node:assert/strict'
        import {createGraphKernel} from '@dajiaohuang/orbcraft/graph/kernel'
        let last
        const render={node(){},edge(){},label(x,y,text){last=text}}
        const [a,b]=await Promise.all([createGraphKernel(render),createGraphKernel(render)])
        for(const [kernel,id,label] of [[a,7,'地球'],[b,42,'Mars']]) {
          kernel.setScene({nodes:[{id,label}]})
          kernel.focus(id,200,200)
          kernel.draw(200,200)
          assert.equal(last,label)
        }
        assert.equal(a.pick(100,100),7)
        assert.equal(b.pick(100,100),42)
        // A made-up dependency network (what the Stellaris technology view of the demo exercised before 0.27.0): directed edges, one
        // required and two alternatives of a group, each drawn once with its alternative flag.
        const edges=[]
        const net=await createGraphKernel({node(){},edge(x,y,u,t,alternative){edges.push([u,t,alternative])},label(){}})
        net.setScene({nodes:[0,1,2,3].map(id=>({id,label:'n'+id,x:id*40,y:(id%2)*40})),edges:[[0,3,0],[1,3,1],[2,3,1]]})
        net.fit(300,200)
        net.draw(300,200)
        assert.equal(edges.length,3)
        assert.deepEqual(edges.map(edge=>edge[2]).sort(),[0,1,1])
      `], {cwd:root})
    }
    // The pack tools (0.33) run from the installed package: the stager wants a packs root, and the notices name
    // Orbcraft once even when the bundle took it from node_modules.
    const stage = join(packageDir, 'tools/packs/stage-atlas.mjs')
    assert.throws(() => execFileSync('node', [stage, join(root, 'staged'), 'solar'], {cwd: root, stdio: 'pipe', env: {...process.env, ORBCRAFT_PACKS: undefined}}), /No packs root/)
    execFileSync('node', ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      import {bundleNotices} from '@dajiaohuang/orbcraft/packs/bundle-notices'
      const text = bundleNotices({outputs: {'app.js': {inputs: {'node_modules/@dajiaohuang/orbcraft/dist/index.js': {bytesInOutput: 1}}}}})
      assert.equal(text.match(/^Orbcraft/gm).length, 1)
      assert.ok(!text.includes('@dajiaohuang/orbcraft '))
    `], {cwd: root})
    await writeFile(join(root, 'consumer.mts'), [
      "import {wrapLongitude} from '@dajiaohuang/orbcraft'",
      "import {createGraphKernel} from '@dajiaohuang/orbcraft/graph/kernel'",
      "import {createOrbcraftAgent} from '@dajiaohuang/orbcraft/agent'",
      "const ok: boolean = (await createOrbcraftAgent().call('eval', {scene: {seed: 31}})).ok",
      "import {xyzSource} from '@dajiaohuang/orbcraft/data'",
      "import {mountMapLibre} from '@dajiaohuang/orbcraft/integrations'",
      "import {KOPPEN_COLORS} from '@dajiaohuang/orbcraft/simulation/solvers'",
      "import {hillshadeGrid} from '@dajiaohuang/orbcraft/terrain/shade'",
      "void [xyzSource, mountMapLibre, KOPPEN_COLORS, hillshadeGrid]",
      "const lon: number = wrapLongitude(190)",
      "void createGraphKernel",
    ].join('\n'))
    execFileSync(process.execPath, [join(process.cwd(), 'node_modules/typescript/bin/tsc'),
      '--module', 'nodenext', '--target', 'es2022', '--strict', '--noEmit', 'consumer.mts'], {cwd: root, stdio: 'inherit'})
    await assert.rejects(access(join(root, 'node_modules/d3-geo-projection')), {code:'ENOENT'})
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, extended.flatMap(path => path.includes('*') ? ids.map(id => path.replace('*', id)) : [path]))
    host.dependencies.three = 'latest'
    await install()
    await assert.rejects(access(join(root, 'node_modules/react')), {code: 'ENOENT'})
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withThree)
    // Resolve both original adapter names in a host without React or either legacy globe engine.
    await writeFile(join(root, 'index.html'), '<div style="width:256px;height:192px"></div><script type="module" src="/native.js"></script>')
    await writeFile(join(root, 'native.js'), `
      import {mountProcedural} from '@dajiaohuang/orbcraft/integrations/procedural'
      import {mountThreeGlobe} from '@dajiaohuang/orbcraft/integrations/three-globe'
      const host = document.querySelector('div')
      const camera = {longitude: 25, latitude: 8, zoom: 2}
      const planet = {id: 'example', name: 'Example', radiusM: 6000000, coordinates: 'body-fixed-east-north-degrees'}
      for (const mount of [() => mountProcedural(host, planet, camera), () => mountThreeGlobe(host, camera)]) {
        const backend = await mount()
        backend.setCamera({...camera, longitude: 45})
        backend.setVectors([])
        await new Promise(resolve => requestAnimationFrame(() => {
          const canvas = host.querySelector('canvas')
          const sample = document.createElement('canvas').getContext('2d')
          sample.drawImage(canvas, 0, 0, 1, 1)
          resolve(sample.getImageData(0, 0, 1, 1).data)
        })).then(rgba => { if (!rgba[3] || !rgba.slice(0,3).some(Boolean)) throw Error('blank globe') })
        backend.dispose()
        if (host.querySelector('canvas')) throw Error('globe not released')
      }
      document.title = 'native globes ready'
    `)
    const nativeConfig: import('vite').InlineConfig = {root, configFile: false, logLevel: 'error', build: {target: 'esnext', outDir: 'native-dist'}}
    await build(nativeConfig)
    const nativeServer = await preview({...nativeConfig, preview: {host: '127.0.0.1', port: await freePort()}})
    try {
      await page.goto(nativeServer.resolvedUrls!.local[0])
      await expect(page).toHaveTitle('native globes ready')
    } finally {await nativeServer.close()}
    Object.assign(host.dependencies, {react: 'latest', geotiff: 'latest'})
    await install()
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withReact)
    host.dependencies.itowns = 'latest'
    host.dependencies['3d-tiles-renderer'] = 'latest'
    await install()
    execFileSync(process.execPath, [join(root, 'node_modules/@dajiaohuang/orbcraft/scripts/itowns-compat.mjs'), 'itowns'], {cwd: root})
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withTiles)
    await writeFile(join(root, 'index.html'), '<div id="host" style="width:600px;height:400px"></div><script type="module" src="/main.js"></script>')
    await writeFile(join(root, 'main.js'), `
      import {Object3D} from 'three'
      import {mountITowns} from '@dajiaohuang/orbcraft/integrations/itowns'
      const up = Object3D.DEFAULT_UP.clone()
      const host = document.querySelector('#host')
      const view = await mountITowns(host, {longitude: 0, latitude: 0, zoom: 2}, true)
      if (!Object3D.DEFAULT_UP.equals(up)) throw Error('iTowns changed the host up vector')
      view.setCamera({longitude: 10, latitude: 20, zoom: 3})
      view.setVectors([])
      document.title = host.querySelector('canvas') ? 'mounted' : 'missing canvas'
      window.release = () => view.dispose()
    `)
    const config: import("vite").InlineConfig = {root, configFile: false, logLevel: 'error', build: {target: 'esnext'}}
    await build(config)
    server = await preview({...config, preview: {host: '127.0.0.1', port: await freePort()}})
    await page.goto(server.resolvedUrls!.local[0])
    await expect(page).toHaveTitle('mounted')
    await page.evaluate(() => window.release())
    await expect(page.locator('#host canvas')).toHaveCount(0)
  } finally {
    await server?.close()
    await rm(root, {recursive: true, force: true, maxRetries: 3})
  }
})

test('portable agent works offline without the main package, dependencies or browser', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft standalone '))
  try {
    const archive = join(process.cwd(), 'artifacts/orbcraft-agent.tgz')
    execFileSync('tar', ['-xzf', archive, '-C', root], {windowsHide: true})
    const cwd = join(root, 'package')
    const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'))
    assert.equal(pkg.dependencies, undefined)
    assert.equal(pkg.peerDependencies, undefined)
    assert.ok((await readFile(join(cwd, 'dist/THIRD-PARTY.md'), 'utf8')).includes('d3-geo'))
    const cli = pkg.bin['orbcraft-agent']
    const experiment = execFileSync('node', [cli, 'batch', 'docs/examples/agent-science.jsonl', '--dir', 'outputs'],
      {cwd, windowsHide:true, encoding:'utf8', timeout:20_000}).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(experiment.length, 6)
    assert(experiment.every(reply => reply.ok))
    assert.equal(experiment[0].climate.series.length, 3)
    assert.equal(experiment[1].gravity.scene, undefined)
    assert.equal(experiment[2].summary.motion, 'sampled')
    assert.equal((await readFile(join(cwd,'outputs','orbit','system-animated.glb'))).toString('ascii',0,4), 'glTF')
    const example = JSON.parse(execFileSync('node', [cli, 'eval', 'docs/examples/agent-planet.json', '--dir', 'outputs'],
      {cwd, windowsHide: true, encoding: 'utf8', timeout: 10_000}))
    assert.equal(example.ok, true)
    const map = JSON.parse(execFileSync(process.execPath, [cli, 'eval', '-', '--dir', 'outputs'], {
      cwd, windowsHide: true, encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH:'', NODE_PATH:'' },
      input: JSON.stringify({kind:'map',name:'offline-map',scene:{width:321,height:165,points:[{id:'origin',at:[0,0]}]},out:['png']}),
    }))
    assert.equal(map.ok,true)
    const raster = await readFile(join(cwd,'outputs','offline-map','map.png'))
    assert.deepEqual([raster.readUInt32BE(16),raster.readUInt32BE(20)],[321,165])
    const folder = join(cwd, 'outputs', 'ice-31')
    assert.deepEqual((await readdir(folder)).sort(), ['height.png', 'manifest.json', 'planet.glb', 'planet.png'])
    const receipt = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
    assert.equal(receipt.scene.longitude, 75)
    assert.equal(receipt.summary.data, 'illustrative')
    const scene = {seed: 31, segments: 16, width: 64, height: 64, fps: 4, seconds: .5}
    const script = join(process.cwd(), 'scripts/agent.mjs')
    const commands = [
      {op: 'eval', scene, preview: 'quad'},
      {op: 'inspect', at: [42, 12]},
      {op: 'eval', kind: 'map', scene: {lines: [{id: 'seam', points: [[170, 0], [-170, 0]]}]}, preview: 'single'},
      {op: 'eval', kind: 'hex', scene: {offset: 'even-q', start: [3, 2]}, preview: 'single'},
    ]
    const input = commands.map(c => JSON.stringify(c)).join('\n')
    const env = {...process.env, NODE_PATH: ''}
    const run = (runtime: string, entry: string, cmd: string, input: string) =>
      execFileSync(runtime, [entry, cmd], {encoding: 'utf8', windowsHide: true, input, env, cwd, timeout: 25_000})
    let video = true
    try {execFileSync('ffmpeg', ['-version'], {windowsHide: true, stdio: 'ignore'})} catch {video = false}
    for (const [suffix, runtime] of [['node', 'node'], ['bun', process.execPath]]) {
      const replies = run(runtime, cli, 'batch', input)
      assert.equal(replies, run(runtime, script, 'batch', input))
      assert.ok(replies.trim().split('\n').every(line => JSON.parse(line).ok))
      const request = {jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-11-25', clientInfo: {name: 'test', version: '1'}, capabilities: {},
      }}
      const mcp = run(runtime, cli, 'mcp', [request, {jsonrpc: '2.0', id: 2, method: 'tools/list'}].map(r => JSON.stringify(r)).join('\n'))
      assert.equal(JSON.parse(mcp.split('\n')[1]).result.tools.length, 5)
      // 0.49: the portable package runs a batch recipe offline, and two runs give one output hash.
      const recipe = join(cwd, 'run-' + suffix + '.json')
      await writeFile(recipe, JSON.stringify({format: 'orbcraft-run/1', scene, variants: [{id: 'a', patch: {}}, {id: 'b', patch: {palette: 'ice'}}],
        map: {points: [{id: 'p', at: [10, 20], label: 'Alder'}]},
        outputs: [{format: 'frames', ffmpeg: 'never'}, {format: 'map-pdf', widthMm: 105, heightMm: 74, reliefDpi: false}, {format: 'gltf', mode: 'texture'}]}))
      const runs = ['1', '2'].map(n => JSON.parse(execFileSync(runtime, [cli, 'run', recipe, '--dir', 'runs', '--name', suffix + n],
        {encoding: 'utf8', windowsHide: true, env, cwd, timeout: 25_000})))
      assert.ok(runs.every(r => r.ok && r.kind === 'run'))
      assert.equal(runs[0].outputHash, runs[1].outputHash)
      assert.equal((await readFile(join(cwd, 'runs', suffix + '1', 'b', 'map-pdf.pdf'))).subarray(0, 8).toString(), '%PDF-1.7')
      const out = ['png', 'quad', 'glb', 'obj', 'stl', 'height']
      if (video) out.push('mp4')
      const response = JSON.parse(run(runtime, cli, 'eval', JSON.stringify({scene, name: suffix, out})))
      assert.equal(response.ok, true)
      const manifest = JSON.parse(await readFile(response.manifest, 'utf8'))
      assert.deepEqual(manifest.files.map((f: {format: string}) => f.format), out)
      if (video) assert.equal((await readFile(join(response.folder, 'planet.mp4'))).subarray(4, 8).toString(), 'ftyp')
    }
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})
