import {graphViewport,type GraphNode} from '../src/graph'
const el=(id:string)=>document.getElementById(id)!
const input=el('query') as HTMLInputElement
const evo=new URLSearchParams(location.search).get('view')==='evo'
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
 type Tech=GraphNode&{key:string;english:string;category:string;area:string;tier:number;cost:number}
 type Row=[string,string,string,number|null,number,number]
 const rows=new Map<number,Row>(), displayed=new Set<number>(), loaded=new Map<number,number>()
 let tech:Tech[]=[],edges:[number,number,number][]=[],bounds:[string,string][]=[],selected=-1
 async function row(id:number){if(!rows.has(id)){const page=Math.floor(id/512);const data=await file<Row[]>('nodes/'+page);data.forEach((r,i)=>rows.set(page*512+i,r))}return rows.get(id)!}
 function redraw(){graph.setScene({tree:true,nodes:[...displayed].sort((a,b)=>a-b).map(id=>{const r=rows.get(id)!;return{id,label:r[1],parent:r[3]}})})}
 async function reveal(id:number){let p:number|null=id;const path:number[]=[];while(p!==null&&!displayed.has(p)){path.push(p);p=(await row(p))[3]}path.forEach(n=>displayed.add(n));redraw();graph.focus(id);show(id)}
 function show(id:number){
 selected=id;const detail=el('detail');detail.replaceChildren()
 const heading=document.createElement('h2'),desc=document.createElement('p');detail.append(heading,desc)
 if(evo){const r=rows.get(id)!;heading.textContent=r[1];desc.textContent=r[2]+' · COL '+r[0]+' · '+r[5]+' 个直接子类群'
 const n=loaded.get(id)??0;if(n<r[5])button(detail,'展开子类群（'+n+'/'+r[5]+'）',()=>{void (async()=>{const ids=Array.from({length:Math.min(64,r[5]-n)},(_,i)=>r[4]+n+i);await Promise.all(ids.map(row));ids.forEach(x=>displayed.add(x));loaded.set(id,n+ids.length);redraw();if(selected===id)show(id)})().catch(message)})
 }else{const n=tech[id];heading.textContent=n.label;desc.textContent=n.english+' · '+n.area+' / '+n.category+' · T'+n.tier+' · 成本 '+n.cost
 for(const [a,b,g] of edges){if(a!==id&&b!==id)continue;const target=a===id?b:a;button(detail,(a===id?'解锁':g?'任选组 '+g:'必需前置')+' · '+tech[target].label,()=>{graph.focus(target);show(target)})}}
 }
 if(evo){const m=await file<{roots:number;count:number;pages:[string,string][];release:string}>('catalogue');bounds=m.pages;for(let i=0;i<m.roots;i++){await row(i);displayed.add(i)}redraw();el('status').textContent=m.release+' · '+m.count.toLocaleString()+' 个分类节点'
 }else{const data=await file<{nodes:Tech[];edges:[number,number,number][]}>('technology');tech=data.nodes;edges=data.edges;graph.setScene({nodes:tech,edges});el('status').textContent=tech.length+' 项科技 · '+edges.length+' 条依赖'}
 graph.fit()
 let generation=0
 input.oninput=()=>{const turn=++generation,q=input.value.trim().toLowerCase(),results=el('results');results.replaceChildren();if(!q)return
 void (async()=>{let hits:[string,number][]=[]
 if(evo){let lo=0,hi=bounds.length;while(lo<hi){const mid=(lo+hi)>>>1;if(bounds[mid][1]<q)lo=mid+1;else hi=mid}for(let p=lo;p<bounds.length&&bounds[p][0]<=q+'\uffff'&&hits.length<12;p++){const batch=await file<[string,number][]>('search/'+p);if(turn!==generation)return;hits.push(...batch.filter(([s])=>s.startsWith(q)).slice(0,12-hits.length))}}
 else hits=tech.filter(n=>[n.label,n.key,n.english].some(s=>s.toLowerCase().includes(q))).slice(0,12).map(n=>[n.label,n.id])
 if(turn!==generation)return;for(const [name,id] of hits)button(results,name,()=>{if(evo)void reveal(id).catch(message);else{graph.focus(id);show(id)}});if(!hits.length)results.textContent='无匹配节点'
 })().catch(message)}
}
void main().catch(message)
