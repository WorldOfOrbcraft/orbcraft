import {readFile, writeFile} from 'node:fs/promises'
const target = new URL('../public/fixtures/triangle.gltf', import.meta.url)
const gltf = JSON.parse(await readFile(target, 'utf8'))
gltf.buffers[0].uri = 'data:application/octet-stream;base64,' + Buffer.from(new Float32Array([-.5,0,0,.5,0,0,0,1,0]).buffer).toString('base64')
await writeFile(target, JSON.stringify(gltf) + '\n')
