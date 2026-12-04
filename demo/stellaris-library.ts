import * as THREE from 'three'
import {pdxModel, pdxClip} from './stellaris-pdx'

interface Variant {name:string; model:string; materials:Record<string,string>}
interface Catalog {version:string; models:string[]; classes:Record<string,Variant[]>; animations:Record<string,string[]>; files:string[]}

export async function openLibrary(scene:THREE.Scene, invalidate:()=>void, resetCamera:()=>void) {
  const status = document.querySelector<HTMLOutputElement>('#surface-status')!
  const body = document.querySelector<HTMLSelectElement>('#body')!
  const select = document.querySelector<HTMLSelectElement>('#library-model')!
  const animation = document.querySelector<HTMLSelectElement>('#library-animation')!
  const search = document.querySelector<HTMLInputElement>('#library-search')!
  const download = document.querySelector<HTMLAnchorElement>('#library-download')!
  const response = await fetch('/local-stellaris/catalog')
  if (!response.ok) throw Error('请通过本机资源库服务打开图鉴')
  const catalog:Catalog = await response.json()
  const paths = new Map(catalog.files.map(k=>[k.toLowerCase(),k]))
  const url = (type:string,path:string)=>'/local-stellaris/'+type+'/'+path.split('/').map(encodeURIComponent).join('/')
  const assetSearch=document.querySelector<HTMLInputElement>('#asset-search')!
  const assetResults=document.querySelector<HTMLSelectElement>('#asset-results')!
  const assetLink=document.querySelector<HTMLAnchorElement>('#asset-download')!
  function selectFile() {
    assetLink.hidden=!assetResults.value
    assetLink.href=url('asset',assetResults.value)
    assetLink.download=assetResults.value.split('/').pop() ?? ''
  }
  function filterFiles() {
    const query=assetSearch.value.trim().toLowerCase()
    const matches=catalog.files.filter(k=>k.toLowerCase().includes(query))
    assetResults.replaceChildren(...matches.slice(0,100).map(k=>new Option(k,k)))
    document.querySelector<HTMLOutputElement>('#asset-count')!.value=
      matches.length>100 ? `显示前 100 个，共 ${matches.length} 个` : `${matches.length} 个`
    selectFile()
  }
  assetSearch.oninput=filterFiles
  assetResults.onchange=selectFile
  filterFiles()
  const bytes = async (file:string) => {
    const r = await fetch(url('asset',file))
    if (!r.ok) throw Error('读取失败 '+file)
    return r.arrayBuffer()
  }
  const names = new Map([...body.options].map(o=>[o.value,o.text]))
  body.replaceChildren(...Object.keys(catalog.classes).sort().map(k=>new Option(names.get(k) ?? k,k)))
  body.add(new Option('全部模型','*'))
  body.value = 'pc_continental'
  document.querySelector<HTMLElement>('#library-controls')!.hidden = false
  let variants:Variant[] = [], revision=0, animRevision=0, frame=0
  let model:THREE.Group | undefined, mixer:THREE.AnimationMixer | undefined
  const textures = new Set<THREE.Texture>()
  function stop() {
    animRevision++
    cancelAnimationFrame(frame)
    mixer?.stopAllAction()
    if (mixer && model) mixer.uncacheRoot(model)
    mixer=undefined
  }
  function release() {
    stop()
    if (model) {
      model.removeFromParent()
      model.traverse(p=>{
        if (p instanceof THREE.Mesh || p instanceof THREE.LineSegments) {p.geometry.dispose(); p.material.dispose()}
        if (p instanceof THREE.SkinnedMesh) p.skeleton.dispose()
      })
      model=undefined
    }
    for (const t of textures) t.dispose()
    textures.clear()
    invalidate()
  }
  async function play() {
    stop()
    const rev = animRevision
    if (!model || !animation.value) return
    try {
      const clip = pdxClip(await bytes(animation.value))
      if (rev!==animRevision || !model) return
      mixer = new THREE.AnimationMixer(model)
      for(const group of model.children) {
        const tracks=clip.tracks.filter(t=>group.getObjectByName(t.name.slice(0,t.name.lastIndexOf('.'))))
        if(tracks.length) mixer.clipAction(new THREE.AnimationClip(clip.name,clip.duration,tracks),group).play()
      }
      let then = performance.now()
      const tick = (now:number) => {
        if (!mixer) return
        mixer.update(Math.min(.1,(now-then)/1000))
        then=now
        invalidate()
        frame=requestAnimationFrame(tick)
      }
      frame=requestAnimationFrame(tick)
    } catch(e) {if(rev===animRevision) status.value=String(e)}
  }
  async function load() {
    release()
    const rev=++revision, v=variants[select.selectedIndex]
    animation.replaceChildren(new Option('静止',''))
    if (!v) {status.value='没有匹配的模型';download.hidden=true;return}
    download.hidden=false
    download.href=url('asset',v.model)
    download.download=v.model.split('/').pop()!
    status.value='读取 '+v.name
    try {
      const buffer=await bytes(v.model)
      if(rev!==revision) return
      model=pdxModel(buffer,(shape,ref)=>{
        const path=v.materials[shape] ?? paths.get((ref.startsWith('gfx/') ? 'base/'+ref : v.model.slice(0,v.model.lastIndexOf('/')+1)+ref).toLowerCase())
        if(!path) return
        const t=new THREE.TextureLoader().load(url('texture',path),invalidate)
        t.flipY=false
        t.wrapS=t.wrapT=THREE.RepeatWrapping
        t.colorSpace=THREE.SRGBColorSpace
        textures.add(t)
        return t
      })
      const bounds=new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere())
      if(!(bounds.radius>0 && Number.isFinite(bounds.radius))) throw Error('该文件没有可显示的三角面')
      model.scale.setScalar(1/bounds.radius)
      model.position.copy(bounds.center).multiplyScalar(-1/bounds.radius)
      scene.add(model)
      const clips=catalog.animations[v.model] ?? []
      for (const path of clips) animation.add(new Option(path.split('/').pop(),path))
      status.value=catalog.version+' · '+v.name+(model.userData.frameOnly ? ' · 骨架 / 定位点' : '')
      resetCamera()
      invalidate()
    } catch(e) {if(rev===revision) {release();status.value=String(e)}}
  }
  function list() {
    const filter=search.value.trim().toLowerCase()
    variants=body.value==='*' ? catalog.models.filter(p=>p.toLowerCase().includes(filter)).map(p=>({name:p,model:p,materials:{}})) : catalog.classes[body.value] ?? []
    select.replaceChildren(...variants.map(v=>new Option(v.name,v.name)))
    void load()
  }
  body.onchange=()=>{search.value='';list()}
  search.oninput=()=>{body.value='*';list()}
  select.onchange=load
  animation.onchange=play
  window.addEventListener('pagehide',()=>{revision++;release()},{once:true})
  list()
}

