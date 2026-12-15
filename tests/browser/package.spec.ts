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
    const host: {private: boolean; type: string; dependencies: Record<string, string>; overrides?: Record<string, string>} = {private: true, type: 'module', dependencies: {'@dajiaohuang/orbcraft': 'file:./' + archives[0]}}
    const install = async () => {
      await writeFile(join(root, 'package.json'), JSON.stringify(host))
      bun(root, 'install')
    }
    await install()
    const packageDir = join(root, 'node_modules/@dajiaohuang/orbcraft')
    const pkg: {exports: Record<string, {types: string; import: string}>} = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
    // `./projections/*` stands for each projection of the catalogue; two of them are tried here.
    const ids = ['azimuthal-equal-area', 'mollweide']
    // `./styles/*` (0.27.0) is a folder of CSS files: a string, checked below.
    for (const [name, target] of Object.entries(pkg.exports).filter(([name]) => name !== './styles/*')) for (const id of name.includes('*') ? ids : ['']) {
      await access(join(packageDir, target.types.replace('*', id)))
      await access(join(packageDir, target.import.replace('*', id)))
    }
    // The style sheets (0.27.0): `./styles/*` maps to `dist/styles/*`, which `sideEffects: ["*.css"]` keeps when a site imports them.
    expect(pkg.exports['./styles/*']).toBe('./dist/styles/*')
    for (const file of ['tokens', 'base', 'components', 'themes/parchment', 'themes/dark-scientific', 'themes/dark-terrain', 'themes/star-chart', 'themes/print']) await access(join(packageDir, 'dist/styles', file + '.css'))
    for (const dep of ['react', 'three', 'itowns']) {
      await assert.rejects(access(join(root, 'node_modules', dep)), {code: 'ENOENT'})
    }
    // Every entry is imported below in Node and Bun, each once the host has the peers it needs; a new
    // entry has to be placed in one of these lists.
    const bare = ['graph', 'graph/kernel', 'native', 'simulation/worker', 'terrain/grid', 'terrain/value-noise', 'terrain/martini', 'view', 'view/interact', 'overlays/pick', 'overlays/cloud', 'themes', 'content/hex', 'canvas', 'terrain', 'overlays', 'adapters', 'editor', 'simulation', 'physics', 'worlds', 'editor/check',
      'content', 'content/seeds', 'content/days', 'content/frames', 'content/antimeridian', 'content/nearest', 'content/transform', 'content/repair', 'content/union', 'content/model', 'content/placing', 'content/evidence-chunks', 'content/levels', 'content/sphere-surface', 'perf', 'perf/steps', 'data', 'data/bytes', 'data/bytes/standalone', 'data/cache', 'data/persistent', 'data/stream', 'data/xyz', 'data/pmtiles', 'data/mvt', 'data/topojson', 'data/terrain-tiles', 'data/points', 'data/verified', 'data/concurrency', 'data/shards', 'data/shapefile', 'data/contours', 'geometry/planar', 'geometry/simplify', 'content/search-facets', 'content/seed-distance',
      'render/worker', 'raster', 'raster/worker', 'server', 'projections', 'projections/*', 'projections/catalog', 'geodesy', 'geodesy/triaxial', 'geodesy/locate', 'geodesy/bodies', 'geodesy/obliquity', 'guides', 'labels', 'bundler', 'site', 'raster/regions',
      'gpu', 'gpu/equal-earth', 'gpu/mercator', 'gpu/orthographic', 'gpu/equirectangular', 'gpu/natural-earth', 'gpu/azimuthal-equal-area',
      'gpu/azimuthal-equidistant', 'gpu/stereographic', 'gpu/gnomonic', 'gpu/mollweide',
      'gpu/sinusoidal', 'gpu/wagner-6', 'gpu/kavrayskiy-7', 'gpu/eckert-4', 'gpu/eckert-6', 'gpu/natural-earth-2', 'gpu/hammer',
      'production/webgpu', 'production/webcodecs', 'production/light', 'production/wgpu',
      'integrations/engines', 'integrations/maplibre', 'integrations/cesium', 'integrations/openglobus', 'integrations/itowns', 'integrations/procedural', 'integrations/three-globe',
      'production', 'production/node', 'production/gpu', 'production/formats', 'production/worker', 'production/cuda']
    const withThree = ['three/planet', 'three/stellar', 'three/geometry', 'three/atmosphere']
    const withReact = ['react', 'react/hooks', 'react/content', 'react/model', 'react/popup', 'react/ui', 'react/editor', 'react/camera', 'react/shell', 'react/map-ui', 'react/graph', 'three', 'three/react', 'data/geotiff', 'procedural']
    const withTiles = ['integrations', 'integrations/tiles']
    expect(Object.keys(pkg.exports).filter(name => name !== '.' && name !== './styles/*').map(name => name.slice(2)).sort())
      .toEqual([...bare, ...withThree, ...withReact, ...withTiles].sort())
    const importSubpaths = (runtime: string, paths: string[]) => execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e',
      "for (const path of process.argv.slice(1)) await import('@dajiaohuang/orbcraft/' + path)", ...paths], {cwd: root})
    for (const runtime of ['node', 'bun']) {
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `if (Boolean(process.versions.bun) !== ${runtime === 'bun'}) process.exit(1)`])
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e',
        "import {wrapLongitude} from '@dajiaohuang/orbcraft'; if (wrapLongitude(190) !== -170) throw Error('longitude')"], {cwd: root})
      execFileSync(runtime === 'bun' ? process.execPath : runtime, ['-e', `
        import assert from 'node:assert/strict'
        import {diffuseTerrain} from '@dajiaohuang/orbcraft/simulation'
        const grid = {width: 2, height: 2, bounds: [-1,-1,1,1], values: Float32Array.of(8,0,0,0)}
        assert.deepEqual([...diffuseTerrain(grid, 1, .25).values], [4,2,2,0])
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
    await writeFile(join(root, 'consumer.mts'), [
      "import {wrapLongitude} from '@dajiaohuang/orbcraft'",
      "import {createGraphKernel} from '@dajiaohuang/orbcraft/graph/kernel'",
      "const lon: number = wrapLongitude(190)",
      "void createGraphKernel",
    ].join('\n'))
    execFileSync(process.execPath, [join(process.cwd(), 'node_modules/typescript/bin/tsc'),
      '--module', 'nodenext', '--target', 'es2022', '--strict', '--noEmit', 'consumer.mts'], {cwd: root, stdio: 'inherit'})
    host.dependencies.three = '0.184.0'
    await install()
    await assert.rejects(access(join(root, 'node_modules/react')), {code: 'ENOENT'})
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withThree)
    Object.assign(host.dependencies, {react: '19.3.1', geotiff: '3.0.5', 'procedural-planets': '0.5.1'})
    await install()
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withReact)
    host.dependencies.itowns = '2.46.0'
    host.dependencies['3d-tiles-renderer'] = '0.5.4'
    // iTowns asks for a range of its geographic package; the patch is for this version.
    host.overrides = {three: '0.184.0', '@itowns/geographic': '2.46.0'}
    await install()
    execFileSync(process.execPath, [join(root, 'node_modules/@dajiaohuang/orbcraft/scripts/itowns-compat.mjs'), 'itowns'], {cwd: root})
    for (const runtime of ['node', 'bun']) importSubpaths(runtime, withTiles)
    await writeFile(join(root, 'index.html'), '<div id="host" style="width:600px;height:400px"></div><script type="module" src="/main.js"></script>')
    await writeFile(join(root, 'main.js'), `
      import {mountITowns} from '@dajiaohuang/orbcraft/integrations/itowns'
      const host = document.querySelector('#host')
      const view = await mountITowns(host, {longitude: 0, latitude: 0, zoom: 2}, true)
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
