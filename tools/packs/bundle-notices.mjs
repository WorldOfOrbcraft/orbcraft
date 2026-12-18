// Inspect the actual browser and worker payloads. A dev dependency or an unused
// re-export need not be installed on the target machine.
import {readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const directory=fileURLToPath(new URL('.',import.meta.url))
const read=path=>readFileSync(path,'utf8').replaceAll('\r\n','\n').trimEnd()
const section=(title,body)=>title+'\n'+'='.repeat(title.length)+'\n\n'+body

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
  for(const dir of dirs){
    const {name,version,license}=JSON.parse(read(join(dir,'package.json')))
    if(locations.has(name))throw Error('More than one bundled copy of '+name+' in '+dir+' and '+locations.get(name))
    locations.set(name,dir)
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
    licenses.set(name,section(`${name} ${version} · ${license}`,terms))
  }
  return [
    'Runtime dependencies. Code is bundled and minified for this distribution.',
    section('Orbcraft · https://github.com/WorldOfOrbcraft/orbcraft',read(join(directory,'../../LICENSE'))),
    ...[...licenses.keys()].sort().map(name=>licenses.get(name))
  ].join('\n\n\n')+'\n'
}
