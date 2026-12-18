import {atlasStyle} from './style'

import {waterScene,waterScenes} from './scenes'
import type {AtlasMode} from './destinations'
export type {AtlasMode} from './destinations'
export function atlasControls(zh:boolean) {
  const t=(a:string,b:string)=>zh?a:b
  const modes={
    scotese:t('深时地球','Deep time'),paleomist:t('冰期','Ice sheets'),
    shelves:t('陆桥与海峡','Land bridges'),messinian:t('古地中海','Messinian'),
    paratethys:t('湖海变迁','Changing lakes'),mediterranean:t('降水位实验','Drawdown'),
  }
  const host=document.createElement('div')
  host.setAttribute('data-orbcraft','paleo')
  const root=host.attachShadow({mode:'open'})
  const style=document.createElement('style')
  style.textContent=atlasStyle
  root.append(style)
  const dialog=document.createElement('dialog')
  root.append(dialog)
  dialog.lang=zh?'zh-Hans':'en'
  dialog.setAttribute('aria-label',t('古地球图集','Palaeo Earth atlas'))
  // Native selects keep touch, keyboard and accessible names. A wrapping copy of the
  // current option can use more than one line even on engines that ellipsise selects.
  const stageSelect=(id:'frames'|'reference',name:string)=>
    `<div class="stage-choice"><select id="${id}"${id==='reference'?' hidden':''} aria-label="${name}"></select><span aria-hidden="true"></span></div>`
  // Only the fixed UI vocabulary enters the template. All model and host data use textContent.
  dialog.innerHTML=`<header><strong>${t('古地球','Palaeo Earth')}</strong>
  <nav aria-label="${t('时段和模型','Time and model')}">${Object.entries(modes).map(([id,name])=>'<button data-mode="'+id+'">'+name+'</button>').join('')}</nav>
  <button id="close" aria-label="${t('关闭','Close')}">×</button></header>
  <main><figure><div id="map"></div>
    <div class="tools"><button id="minus" aria-label="${t('缩小','Zoom out')}">−</button><button id="plus" aria-label="${t('放大','Zoom in')}">+</button>
      <button id="home" title="${t('复位','Recenter')}" aria-label="${t('复位','Recenter')}">⌖</button>
      <button id="grid" title="${t('经纬网','Graticule')}" aria-label="${t('经纬网','Graticule')}" aria-pressed="false">⌗</button></div>
    <div id="probe"></div><div id="locator-note" hidden></div>
    <footer><div class="steps"><button id="prev" aria-label="${t('上一个','Previous')}">‹</button>
      <input id="scrub" type="range" min="0" max="1" step="1" value="0" aria-label="${t('时段或阶段','Epoch or stage')}">
      <button id="next" aria-label="${t('下一个','Next')}">›</button></div><span id="readout"></span></footer>
  </figure>
  <aside><select id="locality" hidden aria-label="${t('选择区域或湖海','Select a region or lake')}"></select><div><div id="eyebrow"></div><h2></h2><p id="initial-note" role="note" hidden></p><p id="status" role="status"></p></div>
    <button id="retry" hidden>${t('重试','Retry')}</button>
    ${stageSelect('frames',t('选择阶段','Select stage'))}
    <p id="why"></p>
    <div id="legend"></div>
    <div id="levels" hidden>
      ${['sea','west','east'].map((name,i)=>'<label id="'+name+'-wrap"><span class="row">'+[t('相对水位','Relative sea level'),t('西盆地','Western basin'),t('东盆地','Eastern basin')][i]+'<output id="'+name+'-value"></output></span><input id="'+name+'" type="range" min="'+(i?'-5500':'-200')+'" max="'+(i?'0':'200')+'" step="'+(i?'1':'1')+'" value="0"></label>').join('')}
      <div class="actions"><button id="baseline">${t('恢复基准','Baseline')}</button>
      <button id="maximum">${t('深降','Deep fall')}</button><button id="dry">${t('假设全干','Assume dry')}</button></div>
    </div>
    <label id="compare-wrap"><input id="compare" type="checkbox" checked><span id="comparison"></span></label>
    ${stageSelect('reference',t('对照阶段','Reference stage'))}
    <label id="locator-wrap" hidden><input id="locator" type="checkbox" checked>${t('现代地形参照','Present-day relief')}</label>
    <div id="measures"></div>
    <div class="actions"><button id="pick">${t('放入托盘','Add to tray')}</button>
    <button id="save"></button></div><hr>
    <details><summary>${t('模型、年代和依据','Model, age and sources')}</summary><p id="notes"></p><div id="sources"></div></details>
    <p id="credit"></p>
  </aside></main>`
  const el=<T extends HTMLElement=HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!
  const button=(id:string)=>el<HTMLButtonElement>('#'+id)
  const field=(id:string)=>el<HTMLInputElement>('#'+id)
  const levels=[field('sea'),field('west'),field('east')]
  const scale=(west:number,east:number,water:number)=>{
    levels.forEach((slider,i)=>{
      slider.value=String([water,west,east][i])
      el('#'+slider.id+'-value').textContent=(slider.valueAsNumber>0?'+':'')+slider.value+' m'
    })
  }
  const legend=(entries:[string,string][])=>{
    el('#legend').replaceChildren(...entries.map(([color,key])=>{
      const item=document.createElement('span')
      item.style.setProperty('--key',color);item.textContent=key
      return item
    }))
  }
  function sources(credit:string,description:string,refs:[string,string][]) {
    el('#notes').textContent=description
    el('#credit').textContent=credit
    el('#sources').replaceChildren(...refs.filter(([,url])=>/^https:\/\//i.test(url)).map(([title,url])=>{
      const a=document.createElement('a')
      a.textContent=title+' ↗';a.href=url;a.rel='noopener noreferrer';a.target='_blank'
      return a
    }))
  }
  function status(message:string,error=false) {
    el('#status').textContent=message;el('#status').dataset.error=String(error);button('retry').hidden=!error
  }
  const locality=el<HTMLSelectElement>('#locality')
  const reference=el<HTMLSelectElement>('#reference')
  function stageLabel(select:HTMLSelectElement) {
    select.nextElementSibling!.textContent=select.options[select.selectedIndex]?.text??''
  }
  function show(mode:AtlasMode,allowPick:boolean) {
    const global=mode==='scotese'||mode==='paleomist',lab=mode==='mediterranean'
    const scene=waterScene(mode)
    const tab=scene&&mode!=='messinian'?'paratethys':mode
    for(const b of dialog.querySelectorAll<HTMLButtonElement>('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===tab))
    locality.hidden=!scene&&mode!=='shelves'
    locality.disabled=true
    locality.replaceChildren()
    if(scene){
      for(const [id,item] of Object.entries(waterScenes))locality.add(new Option(t(...item.name),id))
      locality.value=mode
      locality.disabled=false
    }
    el('#locator-wrap').hidden=!scene
    el('#locator-note').hidden=true
    el('#initial-note').hidden=true
    reference.hidden=true
    reference.replaceChildren()
    el('#comparison').textContent=mode==='shelves'?t('标出后来被海水覆盖的陆地','Highlight land now submerged'):t('叠加另一阶段的岸线','Compare outlines')
    el('#levels').hidden=!(global||lab)
    el('#sea-wrap').hidden=!global
    for(const id of ['west-wrap','east-wrap','maximum','dry'])el('#'+id).hidden=!lab
    el('#compare-wrap').hidden=global||lab
    button('pick').hidden=!global||!allowPick
    field('scrub').style.direction='ltr'
    el('#save').textContent=global||lab?t('导出地形 SVG','Relief SVG'):t('岸线 GeoJSON','Shoreline GeoJSON')
    el('aside').scrollTop=0
    el('#probe').textContent=el('#why').textContent=el('#measures').textContent=''
    el('h2').textContent=scene?t(...scene.name):modes[mode as keyof typeof modes];el('#eyebrow').textContent=''
    legend([]);sources('','',[])
  }
  return {root,host,dialog,el,button,field,levels,legend,sources,status,scale,stageLabel,show,t,locality,reference,
    frames:el<HTMLSelectElement>('#frames'),scrub:field('scrub'),heading:el('h2')}
}
