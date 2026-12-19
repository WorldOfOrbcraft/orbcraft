#!/usr/bin/env node
/** Stage only the requested, redistributable packs. Keep the source evidence next to each manifest.
 * Does not prune a destination or traverse symbolic links. Each consumer supplies its own packs/ root.
 * Shipped in the package since 0.33 (`@dajiaohuang/orbcraft/packs/stage-atlas`, bin `orbcraft-stage-atlas`); the packs
 * themselves are not. From a checkout the source defaults to its public/packs/; from the package pass `{packs}` (or
 * `--packs <dir>`, or the ORBCRAFT_PACKS environment variable) naming a local packs root. */
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

/** The checkout's packs root, next to this script's repository; absent in the installed package. */
export const checkoutPacks = fileURLToPath(new URL('../../public/packs/',import.meta.url))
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
export function stageAtlasPacks(destination,...args) {
  const options=args.length&&typeof args.at(-1)==='object'&&args.at(-1)!==null?args.pop():{}
  const names=args
  const root=resolve(destination)
  if(!names.length||names.some(name=>!Object.hasOwn(groups,name)))throw Error('Specify solar or paleo')
  const packs=resolve(options.packs??(process.env.ORBCRAFT_PACKS||checkoutPacks))
  if(!existsSync(packs)||!statSync(packs).isDirectory())
    throw Error('No packs root at '+packs+'. The package ships the tool, not the packs: pass {packs} or --packs <dir> naming a local packs root')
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

function isMain() {
  if(!process.argv[1])return false
  try{return realpathSync(resolve(process.argv[1]))===realpathSync(fileURLToPath(import.meta.url))}catch{return false}
}
if(isMain()) {
  const args=process.argv.slice(2), at=args.indexOf('--packs')
  const packsRoot=at>=0?args.splice(at,2)[1]:undefined
  const [target,...names]=args
  if(!target||at>=0&&!packsRoot)throw Error('Usage: stage-atlas.mjs <destination> solar|paleo [paleo] [--packs <packs-root>]')
  console.log(stageAtlasPacks(target,...names,packsRoot?{packs:packsRoot}:{}))
}
