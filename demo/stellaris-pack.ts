import {strFromU8, unzipSync} from 'three/addons/libs/fflate.module.js'
import {decodeProject} from '../src/editor/project'
import type {StellarisWorld, StellarisClassId} from '../src/worlds/stellaris'

export const packUrl='/packs/stellaris/stellaris.orbcraft.zip'
interface Entry {
  id:StellarisClassId
  name:string
  path:string
  kind:StellarisWorld['kind']
  seed:number
  palette:string[]
  domain:[number,number]
}
type PreviewWorld = StellarisWorld extends infer W ? W extends StellarisWorld ? Omit<W,'entry'> : never : never

export async function loadStellarisPack() {
  const response=await fetch(packUrl)
  if(!response.ok) throw Error('资源包读取失败 '+response.status)
  const archive=new Uint8Array(await response.arrayBuffer())
  function member(path:string) {
    const data=unzipSync(archive,{filter:file=>file.name===path})[path]
    if(!data) throw Error('资源包缺少 '+path)
    return strFromU8(data)
  }
  const catalog=JSON.parse(member('catalog.json'))
  if(catalog.format!=='orbcraft-stellaris-pack-v1') throw Error('资源包格式不匹配')
  const entries=new Map<string,Entry>((catalog.entries as Entry[]).map(e=>[e.id,e]))
  function read(id:string):PreviewWorld {
    const entry=entries.get(id)!
    const {seed,kind}=entry
    const data=member(entry.path)
    switch(kind) {
      case 'terrain': {
        const project=decodeProject(data)
        return {kind,seed,project,surfaceLayers:[{kind:'scalar',id,grid:project.terrain,
          palette:entry.palette,domain:entry.domain,opacity:1}]}
      }
      case 'geometry': return {kind,seed,geometry:JSON.parse(data)}
      case 'gas': return {kind,seed,settings:JSON.parse(data)}
      case 'stellar': return {kind,seed,stellar:JSON.parse(data)}
    }
  }
  return {entries,read}
}
