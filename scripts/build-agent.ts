// A relocatable Node/Bun tool. Keep lazy imports and the CPU worker, bundle the map's D3 dependencies.
import {chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {build} from 'vite'

const target = 'artifacts/agent'
const result = await build({
  configFile: false, logLevel: 'warn', publicDir: false,
  build: {
    outDir: join(target, 'dist'), emptyOutDir: true, target: 'es2022', minify: true,
    license: {fileName: 'THIRD-PARTY.md'},
    lib: {entry: {agent: 'src/agent/index.ts', 'production-worker': 'src/production/worker.ts'}, formats: ['es']},
    rolldownOptions: {
      external: id => id.startsWith('node:'),
      // production/frames resolves ../production-worker.js from the lazy encoder chunk.
      output: {entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js'},
    },
  },
})
const files: string[] = []
let bytes = 0
for (const bundle of Array.isArray(result) ? result : [result]) {
  if (!('output' in bundle)) throw Error('Expected an agent build output')
  for (const item of bundle.output) {
    const path = 'dist/' + item.fileName
    files.push(path)
    bytes += readFileSync(join(target, path)).length
    if (item.type === 'chunk') {
      for (const spec of [...item.imports, ...item.dynamicImports]) {
        if (!spec.startsWith('node:') && !bundle.output.some(chunk => chunk.fileName === spec))
          throw Error('Unexpected agent dependency ' + spec)
      }
    }
  }
}
const {version, license} = JSON.parse(readFileSync('package.json', 'utf8'))
for (const file of ['scripts/agent.mjs', 'docs/agent-backends.md', 'docs/examples/agent-session.jsonl', 'docs/examples/agent-science.jsonl', 'docs/examples/agent-continuation.jsonl', 'docs/examples/agent-fragments.jsonl', 'docs/examples/agent-materials.jsonl', 'docs/examples/agent-planet.json', 'docs/examples/agent-gas.json', 'docs/examples/agent-clouds.json', 'docs/examples/agent-studio.jsonl', 'docs/examples/agent-system.jsonl', 'docs/examples/agent-offline.jsonl', 'LICENSE']) {
  const path = join(target, file)
  mkdirSync(dirname(path), {recursive: true})
  copyFileSync(file, path)
  files.push(file)
}
chmodSync(join(target, 'scripts/agent.mjs'), 0o755)
const pkg = {
  name: '@dajiaohuang/orbcraft-agent', version, license, private: true, type: 'module',
  bin: {'orbcraft-agent': 'scripts/agent.mjs'}, exports: {'.': './dist/agent.js'}, files: files.sort(),
}
writeFileSync(join(target, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
writeFileSync(join(target, 'README.md'), [
  '# Orbcraft Agent', '',
  'From this folder run these commands with Node or substitute Bun. The runtime has no package dependencies.', '',
  '```sh',
  'node scripts/agent.mjs spec',
  'node scripts/agent.mjs batch docs/examples/agent-session.jsonl',
  'node scripts/agent.mjs batch docs/examples/agent-science.jsonl --dir ./science-output',
  'node scripts/agent.mjs eval docs/examples/agent-planet.json --dir ./outputs',
  'node scripts/agent.mjs eval docs/examples/agent-gas.json --dir ./outputs',
  'node scripts/agent.mjs spec planet',
  'node scripts/agent.mjs spec media',
  'node scripts/agent.mjs batch docs/examples/agent-offline.jsonl --dir ./offline',
  'node scripts/agent.mjs spec system',
  'node scripts/agent.mjs batch docs/examples/agent-system.jsonl --dir ./systems',
  'node scripts/agent.mjs spec presets',
  'node scripts/agent.mjs batch docs/examples/agent-studio.jsonl --dir ./studio',
  'node scripts/agent.mjs mcp',
  '```', '',
  'The batch example runs in memory. The eval example writes PNG, GLB, height and manifest.json in outputs/ice-31.',
  'Use a fresh name or output root to run the export again. Existing folders are never overwritten.',
  'Connect a client to the mcp command over stdio. Call orbcraft_inspect with {"topic":"spec"} to start.',
  'Procedural planets and system trajectory visualizations are illustrative. GIF and lossless APNG are built in. MP4, WebM and soundtrack require FFmpeg. Map PNG uses the built-in CPU renderer.',
  'The system example exports into systems/transit. Open system.html offline or import system-animated.glb. The WAV is artistic sonification.',
  'See dist/THIRD-PARTY.md for bundled dependency licenses.',
  'Use the prop preset and out ["unity","unreal"] for a Built-in Standard prefab package and a single-level PBR GLB.',
  'The two outputs use a 2 m longest axis by default. Override it with options.diameterM.',
  'Use orbit or flyby with preview "storyboard". Inspect the timeline before writing MP4, WebM or animated GLB.',
  '',
].join('\n'))
console.log(target + ' – ' + bytes + ' bytes in dist, including notices. No package installation needed.')
