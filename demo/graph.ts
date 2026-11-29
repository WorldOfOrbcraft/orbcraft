import {graphViewport,type GraphNode} from '../src/graph'
const el=(id:string)=>document.getElementById(id)!
const input=el('query') as HTMLInputElement
const evo=new URLSearchParams(location.search).get('view')==='evo'
el(evo?'evo-tab':'tech-tab').setAttribute('aria-current','page')
el('title').textContent=evo?'生命分类图谱':'群星科技依赖'
input.placeholder=evo?'输入学名，例如 Homo sapiens':'科技名称或 ID'
const cache=new Map<string,Promise<unknown>>()
function file<T>(name:string):Promise<T>{
  if(!cache.has(name))cache.set(name,fetch('/graph-data/'+name+'.json').then(r=>{if(!r.ok)throw Error('HTTP '+r.status+' · '+name);return r.json()}).catch(e=>{cache.delete(name);throw e}))
  return cache.get(name) as Promise<T>
}
function button(root:HTMLElement,text:string,action:()=>void){const b=document.createElement('button');b.textContent=text;b.onclick=action;root.append(b)}
function message(e:unknown){el('status').textContent=String(e)}
async function main(){
 const graph=await graphViewport(document.querySelector('canvas')!,id=>show(id))
 el('fit').onclick=()=>graph.fit();el('plus').onclick=()=>graph.zoom(1.5);el('minus').onclick=()=>graph.zoom(1/1.5)
 const settings=[['density','labelDensity',1],['radius','nodeRadius',4],['opacity','edgeOpacity',0.4]] as const
 for(const [id,key,initial] of settings){
   const slider=el(id) as HTMLInputElement
   const saved=localStorage.getItem('orbcraft.graph.'+key)
   slider.value=saved??String(initial)
   const apply=()=>graph.setAppearance({[key]:slider.valueAsNumber})
   apply();slider.oninput=()=>{apply();localStorage.setItem('orbcraft.graph.'+key,slider.value)}
 }
 el('reset').onclick=()=>{for(const [id,key,initial] of settings){(el(id) as HTMLInputElement).value=String(initial);graph.setAppearance({[key]:initial});localStorage.removeItem('orbcraft.graph.'+key)}}
 const area=el('area') as HTMLSelectElement,tier=el('tier') as HTMLSelectElement
 const areas:Record<string,string>={physics:'物理学',engineering:'工程学',society:'社会学'}
 let isolated=false
 let limit=18
 type Tech=GraphNode&{key:string;english:string;category:string;area:string;tier:number;cost:number|string;sourceFile:string;rare:boolean;repeatable:boolean;swaps:string[];unlocks?:{kind:string;key:string;label:string}[]}
 type Row=[string,string,string,number|null,number,number]
 const rows=new Map<number,Row>(), displayed=new Set<number>(), loaded=new Map<number,number>()
 let tech:Tech[]=[],edges:[number,number,number][]=[],bounds:[string,string][]=[],selected=-1
 async function row(id:number){if(!rows.has(id)){const page=Math.floor(id/512);const data=await file<Row[]>('nodes/'+page);data.forEach((r,i)=>rows.set(page*512+i,r))}return rows.get(id)!}
 function redraw(){graph.setScene({tree:true,nodes:[...displayed].sort((a,b)=>a-b).map(id=>{const r=rows.get(id)!;return{id,label:r[1],parent:r[3]}})})}
 async function reveal(id:number){let p:number|null=id;const path:number[]=[];while(p!==null&&!displayed.has(p)){path.push(p);p=(await row(p))[3]}path.forEach(n=>displayed.add(n));redraw();graph.focus(id);show(id)}
 function show(id:number){
 selected=id;const detail=el('detail');detail.replaceChildren()
 const close=document.createElement('button');close.className='close';close.textContent='×';close.setAttribute('aria-label','关闭详情');close.onclick=()=>detail.replaceChildren();detail.append(close)
 for(const result of el('results').querySelectorAll<HTMLButtonElement>('button[data-id]'))result.setAttribute('aria-pressed',String(Number(result.dataset.id)===id))
 const heading=document.createElement('h2'),desc=document.createElement('p');detail.append(heading,desc)
 if(evo){const r=rows.get(id)!;heading.textContent=r[1];desc.textContent=r[2]+' · COL '+r[0]+' · '+r[5]+' 个直接子类群'
 const n=loaded.get(id)??0;if(n<r[5])button(detail,'展开子类群（'+n+'/'+r[5]+'）',()=>{void (async()=>{const ids=Array.from({length:Math.min(64,r[5]-n)},(_,i)=>r[4]+n+i);await Promise.all(ids.map(row));ids.forEach(x=>displayed.add(x));loaded.set(id,n+ids.length);redraw();if(selected===id)show(id)})().catch(message)})
 }else{const n=tech[id];heading.textContent=n.label;desc.textContent=n.english+' · '+areas[n.area]+' / '+n.category+' · T'+n.tier+' · 成本 '+n.cost
 button(detail,isolated?'恢复完整网络':'只看相邻科技',()=>{isolated=!isolated;locate(id)})
 const meta=document.createElement('small');meta.textContent=[n.rare?'稀有':'',n.repeatable?'可重复':'',...n.swaps,n.key,n.sourceFile?.split('/').pop()].filter(Boolean).join(' · ');detail.append(meta)
 for(const [a,b,g] of edges){if(a!==id&&b!==id)continue;const target=a===id?b:a;button(detail,(a===id?'解锁':g?'任选组 '+g:'必需前置')+' · '+tech[target].label,()=>locate(target))}
 if(n.unlocks?.length){const list=document.createElement('details'),summary=document.createElement('summary');summary.textContent='所需此科技的项目 · '+n.unlocks.length;list.append(summary);for(const item of n.unlocks){const line=document.createElement('small');line.textContent=item.label+' · '+item.kind;list.append(line)}detail.append(list)}
 }
 }
 function locate(id:number){
 const target=tech[id]
 if(area.value && area.value!==target.area)area.value=''
 if(tier.value && Number(tier.value)!==target.tier)tier.value=''
 const scope=tech.filter(n=>(!area.value||n.area===area.value)&&(!tier.value||n.tier===Number(tier.value)))
 const scopeIds=new Set(scope.map(n=>n.id))
 const links=isolated?edges.filter(([a,b])=>a===id||b===id):edges.filter(([a,b])=>scopeIds.has(a)&&scopeIds.has(b))
 const ids=new Set([id,...links.flatMap(([a,b])=>[a,b])])
 graph.setScene({nodes:isolated?tech.filter(n=>ids.has(n.id)):scope,edges:links})
 graph.focus(id);show(id)

 }
 if(evo){const m=await file<{roots:number;count:number;pages:[string,string][];release:string}>('catalogue');bounds=m.pages;for(let i=0;i<m.roots;i++){await row(i);displayed.add(i)}redraw();el('status').textContent=m.release+' · '+m.count.toLocaleString()+' 个分类节点'
 }else{const data=await file<{nodes:Tech[];edges:[number,number,number][];revision:string}>('technology');tech=data.nodes;edges=data.edges;graph.setScene({nodes:tech,edges});el('status').textContent=data.revision+' · '+tech.length+' 项科技 · '+edges.length+' 条依赖'
 el('facets').hidden=false
 for(const v of [...new Set(tech.map(n=>n.tier))].sort((a,b)=>a-b))tier.add(new Option('T'+v,String(v)))}
 graph.fit()
 if(!evo)el('fit').onclick=()=>{area.value='';tier.value='';refresh();isolated=false;graph.setScene({nodes:tech,edges});graph.fit();el('detail').replaceChildren()}
 let generation=0
 const search=()=>{const turn=++generation,q=input.value.trim().toLowerCase(),results=el('results');results.replaceChildren();if(!q&&evo)return
 void (async()=>{let hits:[string,number][]=[]
 if(evo){let lo=0,hi=bounds.length;while(lo<hi){const mid=(lo+hi)>>>1;if(bounds[mid][1]<q)lo=mid+1;else hi=mid}for(let p=lo;p<bounds.length&&bounds[p][0]<=q+'\uffff'&&hits.length<12;p++){const batch=await file<[string,number][]>('search/'+p);if(turn!==generation)return;hits.push(...batch.filter(([s])=>s.startsWith(q)).slice(0,12-hits.length))}}
 else {
   const matches=tech.filter(n=>(!area.value||n.area===area.value)&&(!tier.value||n.tier===Number(tier.value))&&[n.label,n.key,n.english,...(n.swaps??[])].some(s=>s.toLowerCase().includes(q)))
   for(const n of matches.slice(0,limit)){
     button(results,n.label+' · T'+n.tier,()=>locate(n.id))
     const btn=results.lastElementChild as HTMLButtonElement;btn.dataset.id=String(n.id);btn.setAttribute('aria-pressed',String(n.id===selected))
   }
   if(limit<matches.length)button(results,'继续显示（'+limit+'/'+matches.length+'）',()=>{limit+=30;search()})
   if(!matches.length)results.textContent='无匹配科技'
   return
 }
 if(turn!==generation)return;for(const [name,id] of hits)button(results,name,()=>{if(evo)void reveal(id).catch(message);else{graph.focus(id);show(id)}});if(!hits.length)results.textContent='无匹配节点'
 })().catch(message)}
 const refresh=()=>{limit=18;search()}
 function filterScene(){
   isolated=false
   const nodes=tech.filter(n=>(!area.value||n.area===area.value)&&(!tier.value||n.tier===Number(tier.value)))
   const ids=new Set(nodes.map(n=>n.id));graph.setScene({nodes,edges:edges.filter(([a,b])=>ids.has(a)&&ids.has(b))});graph.fit()
   el('detail').replaceChildren();refresh()
 }
 input.oninput=refresh;area.onchange=filterScene;tier.onchange=filterScene
 if(!evo){
   const matrix=el('matrix'),levels=[...new Set(tech.map(n=>n.tier))].sort((a,b)=>a-b)
   matrix.style.gridTemplateColumns='auto repeat('+levels.length+',1fr)'
   matrix.append(document.createElement('span'))
   for(const level of levels){const mark=document.createElement('span');mark.textContent='T'+level;matrix.append(mark)}
   for(const [key,name] of Object.entries(areas)){
     const title=document.createElement('span');title.textContent=name.slice(0,2);matrix.append(title)
     for(const level of levels){const count=tech.filter(n=>n.area===key&&n.tier===level).length
       button(matrix,String(count),()=>{area.value=key;tier.value=String(level);filterScene()})
       const cell=matrix.lastElementChild as HTMLButtonElement;cell.disabled=!count;cell.title=name+' · T'+level+' · '+count+' 项科技';cell.setAttribute('aria-label',cell.title);cell.style.background='rgba(99,175,139,'+Math.min(.7,.08+count/160)+')'
     }
   }
 }
 search()
 if(!evo){const first=tech.find(n=>n.key==='tech_growth_chamber_1')??tech[0];graph.focus(first.id);show(first.id)}
 document.addEventListener('keydown',e=>{if(e.key==='/'&&!(e.target instanceof HTMLInputElement)){e.preventDefault();input.focus()}if(e.key==='Escape'){el('detail').replaceChildren();(el('settings') as HTMLDetailsElement).open=false}})
}
void main().catch(message)
