import {openPaleoExplorer} from '../../src/paleo/explorer'

const host=document.getElementById('host')!
void openPaleoExplorer({
  baseUrl:'/public/packs/paleo/',lang:'zh',series:'scotese',yearsBP:100000000,
  initialNotice:'图集对照 <100 Ma>。',
  worker:()=>new Worker(new URL('./paleo-worker.ts',import.meta.url),{type:'module'}),
  onPick(value){host.textContent=JSON.stringify(value)},
  save(name,data){
    host.dataset.filename=name
    if(name.endsWith('.svg')){
      const doc=new DOMParser().parseFromString(data,'image/svg+xml')
      if(doc.querySelector('parsererror,script,image'))throw Error('Expected a vector-only SVG')
      host.dataset.vector=String(doc.querySelectorAll('path').length)
    }else{
      const geo=JSON.parse(data)
      if(!geo.license||!geo.attribution)throw Error('Missing export credit')
      host.dataset.vector=geo.stage?.id??geo.features[0].geometry.type
    }
  },
})
