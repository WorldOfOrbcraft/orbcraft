// Inspect the actual browser and worker payloads. A dev dependency or an unused
// re-export need not be installed on the target machine.
// Shipped in the package since 0.33 (`@dajiaohuang/orbcraft/packs/bundle-notices`). Orbcraft's own notice heads the
// list once: a bundle that takes Orbcraft from node_modules (the installed package) adds no second entry for it, and
// copies of one library at one version in several folders (hoisted and nested) give a single entry.
import {readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const directory=fileURLToPath(new URL('.',import.meta.url))
const read=path=>readFileSync(path,'utf8').replaceAll('\r\n','\n').trimEnd()
const section=(title,body)=>title+'\n'+'='.repeat(title.length)+'\n\n'+body
/** This library's package name, read from the package.json beside the tool (checkout or installed package). */
const self=JSON.parse(read(join(directory,'../../package.json'))).name

export function bundleNotices(metafile, root=process.cwd()){
  const dirs=new Set()
  for(const output of Object.values(metafile.outputs)){
    for(const [key,input] of Object.entries(output.inputs)){
      if(!input.bytesInOutput)continue
      const path=key.replaceAll('\\','/'),parts=path.split('/')
      const i=parts.lastIndexOf('node_modules')
      if(i<0)continue
      const end=i+(parts[i+1].startsWith('@')?3:2)
      dirs.add(resolve(root,parts.slice(0,end).join('/')))
    }
  }
  const licenses=new Map()
  const locations=new Map()
  for(const dir of [...dirs].sort()){
    const {name,version,license}=JSON.parse(read(join(dir,'package.json')))
    // Orbcraft's notice is the heading section.
    if(name===self)continue
    const seen=locations.get(name)
    if(seen&&seen.version!==version)throw Error('More than one bundled version of '+name+': '+version+' in '+dir+' and '+seen.version+' in '+seen.dir)
    let terms
    if(name==='lerc'){
      const note=read(join(dir,'README.md')).split('## Licensing')[1]
      if(!note?.includes('Esri')||license!=='Apache-2.0')throw Error('Review the LERC distribution notices')
      terms=note.trim().replace('&copy;','©')+'\n\n'+read(join(directory,'licenses/Apache-2.0.txt'))
    }else{
      terms=read(join(dir,'LICENSE'))
      if(name==='pako'){
        const zlib=read(join(dir,'lib/zlib/inflate.js')).split("use strict';")[1]?.split('const adler32')[0]
        if(!zlib?.includes('This notice may not be removed'))throw Error('Review pako zlib notices')
        terms+='\n\n'+zlib.trim()
      }
    }
    const entry=section(`${name} ${version} · ${license}`,terms)
    if(seen){
      if(licenses.get(name)!==entry)throw Error('Bundled copies of '+name+' '+version+' in '+dir+' and '+seen.dir+' carry different notices')
      continue
    }
    locations.set(name,{dir,version})
    licenses.set(name,entry)
  }
  return [
    'Runtime dependencies. Code is bundled and minified for this distribution.',
    section('Orbcraft · https://github.com/WorldOfOrbcraft/orbcraft',read(join(directory,'../../LICENSE'))),
    ...[...licenses.keys()].sort().map(name=>licenses.get(name))
  ].join('\n\n\n')+'\n'
}
