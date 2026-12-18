/** Stage only the requested, redistributable packs. Keep the source evidence next to each manifest.
 * Does not prune a destination or traverse symbolic links. Each consumer supplies its own packs/ root. */
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const packs = fileURLToPath(new URL('../../public/packs/',import.meta.url))
const groups = {
  solar:['solar/surfaces'],
  paleo:['paleo/epochs','paleo/messinian','paleo/paratethys','paleo/mediterranean','paleo/agassiz','paleo/megachad','paleo/bonneville','paleo/aral','paleo/juye','paleo/shelves','paleo/reference']
}
function claims(folder) {
  const manifest=join(folder,'manifest.json')
  const index=JSON.parse(readFileSync(existsSync(manifest)?manifest:join(folder,'index.json'),'utf8'))
  const entries=index.frames?.flatMap(frame=>frame.levels) ??
    index.bodies?.flatMap(body=>[...body.color.levels,...(body.elevation?.levels??[]),...(body.clouds?.levels??[]),...(body.water?.levels??[])]) ??
    index.stages ?? index.regions ?? [index]
  if(!entries.length)throw Error('Empty pack '+folder)
  const expected=new Map(entries.map(item=>[item.file,item]))
  if(index.bed?.file)expected.set(index.bed.file,index.bed)
  for (const stage of index.stages??[]) if(stage.contextFile){
    if(!stage.contextSha256)throw Error('Missing context checksum '+stage.contextFile)
    expected.set(stage.contextFile,{file:stage.contextFile,sha256:stage.contextSha256})
  }
  return expected
}

const digest=data=>createHash('sha256').update(data).digest('hex')
export function stageAtlasPacks(destination,...names) {
  const root=resolve(destination)
  if(!names.length||names.some(name=>!Object.hasOwn(groups,name)))throw Error('Specify solar or paleo')
  let files=0,bytes=0,copied=0,verified=0
  for(const group of new Set(names.flatMap(name=>groups[name]))) {
    const folder=join(packs,group), expected=claims(folder)
    function visit(dir) {
      for(const entry of readdirSync(join(folder,dir),{withFileTypes:true})) {
        if(entry.name.startsWith('.'))continue
        const name=dir+entry.name
        if(entry.isDirectory()){visit(name+'/');continue}
        if(!entry.isFile())throw Error('Unexpected pack entry '+name)
        const data=readFileSync(join(folder,name)), item=expected.get(name)
        if(item?.sha256) {
          if((item.bytes!==undefined&&item.bytes!==data.length)||digest(data)!==item.sha256)throw Error('Failed verification '+group+'/'+name)
          verified++
        }
        expected.delete(name)
        let parent=root
        for(const part of (group+'/'+dir).split('/').filter(Boolean)){
          parent=join(parent,part)
          if(existsSync(parent)&&!lstatSync(parent).isDirectory())throw Error('Expected directory '+parent)
        }
        mkdirSync(parent,{recursive:true})
        const path=join(parent,entry.name)
        if(existsSync(path)&&!lstatSync(path).isFile())throw Error('Expected file '+path)
        if(!existsSync(path)||!data.equals(readFileSync(path))){writeFileSync(path,data);copied++}
        files++;bytes+=data.length
      }
    }
    visit('')
    if(expected.size)throw Error('Missing pack entries '+Array.from(expected.keys()).join(', '))
  }
  return {files,bytes,copied,verified}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [, ,target,...groups]=process.argv
  if(!target)throw Error('Usage: stage-atlas.mjs <packs-directory> solar|paleo [paleo]')
  console.log(stageAtlasPacks(target,...groups))
}
