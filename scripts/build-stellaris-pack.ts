import {readFile, writeFile} from 'node:fs/promises'
import {zipSync, strToU8} from 'three/addons/libs/fflate.module.js'
import {createStellarisWorld, stellarisClasses, stellarisDisplayName} from '../demo/stellaris-worlds'
import {decodeProject, encodeProject} from '../src/editor/project'

// Private installation data supplies the class inventory. All visual recipes are authored by Orbcraft.
const source = JSON.parse(await readFile(process.argv[2] ?? '.local/stellaris-assets/manifest.json','utf8'))
const files:Record<string,Uint8Array> = {}
const entries = []
const habitatNames:Record<string,string> = {
  pc_crystal_habitat:'Crystal Habitat', pc_warden_guardian:'Warden Guardian',
}
for (const id of Object.keys(source.classes).sort()) {
  const base = stellarisClasses.find(c=>c.id===id || (c.id==='pc_habitat' && Object.hasOwn(habitatNames,id)))
  if (!base) throw Error('Missing Orbcraft recipe for '+id)
  const world = createStellarisWorld(base.id,{width:129})
  const path = world.kind==='terrain' ? 'projects/'+id+'.orbcraft.json' : 'recipes/'+id+'.json'
  if (world.kind==='terrain') {
    const text = encodeProject(world.project)
    decodeProject(text)
    files[path]=strToU8(JSON.stringify(JSON.parse(text)))
  } else {
    const recipe = world.kind==='gas' ? world.settings : world.kind==='geometry' ? world.geometry : world.stellar
    files[path]=strToU8(JSON.stringify(recipe))
  }
  entries.push({id, name:habitatNames[id] ?? stellarisDisplayName(base.id), kind:world.kind,
    seed:world.seed, recipeClass:base.id, path,
    ...(world.kind==='terrain' ? {palette:world.surfaceLayers[0].palette,domain:world.surfaceLayers[0].domain} : {})})
}
files['catalog.json']=strToU8(JSON.stringify({format:'orbcraft-stellaris-pack-v1',reference:source.version,
  description:'Illustrative Orbcraft worlds. Terrain, palettes, dimensions and geometry are authored parameters.',
  entries},null,2))
await writeFile('public/packs/stellaris/stellaris.orbcraft.zip',zipSync(files,{level:6,mtime:new Date(2000,0,1)}))
console.log(entries.length+' classes, '+Object.keys(files).length+' members')
