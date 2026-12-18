import {waterScene,waterScenes,type WaterMode} from './scenes'

export type AtlasMode='scotese'|'paleomist'|'shelves'|'mediterranean'|WaterMode
export interface AtlasTarget {
  series:AtlasMode
  yearsBP?:number
  region?:string
  stage?:string
}

export function isAtlasMode(value:unknown):value is AtlasMode {
  return value==='scotese'||value==='paleomist'||value==='shelves'||value==='mediterranean'
    || (typeof value==='string' && !!waterScene(value))
}

/** Compact, localised links for host navigation. Display text never enters a request URL. */
export function atlasDestinations(language:'en'|'zh') {
  const i=language==='zh'?0:1
  const links:[AtlasMode,string][]=[
    ['scotese',['大陆漂移','Continental drift'][i]],
    ['paleomist',['冰期地球','Ice sheets'][i]],
  ]
  for (const id of Object.keys(waterScenes) as WaterMode[]) links.push([id,waterScenes[id].short[i]])
  links.push(['shelves',['陆桥与海峡','Land bridges'][i]],['mediterranean',['降水位实验','Basin experiment'][i]])
  return links
}

/** Read a URL fragment or query without loading rendering code. Look up stage
 * and region identifiers in the chosen manifest, never as arbitrary paths. */
export function readAtlasTarget(query:{get(key:string):string|null}):AtlasTarget|undefined {
  const series=query.get('atlas')
  if(!isAtlasMode(series)) return
  const target:AtlasTarget={series}
  const id=(key:string)=>{
    const value=query.get(key)
    return value && /^[a-z0-9][a-z0-9_-]{0,95}$/i.test(value)?value:undefined
  }
  if(waterScene(series)){
    const stage=id('stage')
    if(stage)target.stage=stage
  } else if(series!=='mediterranean'){
    const year=query.get('bp')
    if(year && /^\d{1,9}$/.test(year))target.yearsBP=Number(year)
    if(series==='shelves'){
      const region=id('region')
      if(region)target.region=region
    }
  }
  return target
}
