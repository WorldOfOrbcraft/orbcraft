import {geoContains} from 'd3-geo'
import type {FeatureCollection, MultiPolygon, Polygon} from '../core/geojson'
import {safeRelativePath, fetchVerified, parseVerifiedJson} from '../data/verified'
import {rewindForD3} from '../geometry/winding'
import type {Shoreline} from './globe'

type Polygons = FeatureCollection<Polygon|MultiPolygon>
interface BoundaryAsset {file:string;sha256:string}
interface ClassifiedShore {
  bed:Polygons
  seasonal:Polygons
  noData:Polygons
  traces:Polygons
  originals:Polygons['features']
}
export interface WaterStage {
  /** Set only for surveyed classes. An empty permanent layer is meaningful
   * only when the survey explicitly marks its state and zero area. */
  state?:'permanent-water'|'seasonal-only'|'no-water-observed'|'insufficient'
  empty?:boolean
  /** Months with observations covering at least half the lakebed. */
  monthlyObservation?:{monthsObserved:number[]}
  observedFraction?:number
  belowThresholdWater?:Partial<Record<'permanent'|'seasonal',{pixels:number;km2:number;pixelCentres:[number,number][] }>>
  contextFile?:string
  contextSha256?:string
  id:string
  labelEn:string
  labelZh:string
  levelM:number|null
  levelWestM?:number
  levelEastM?:number
  ageMa:number|null
  ageRangeBP?:[number,number]
  kind?:string
  source?:string
  dateLabel?:string
  ageNote?:string
  levelNote?:string
  levelNoteZh?:string
  permanentClassKm2?:number
  filledHolesKm2?:number
  seasonalWaterKm2?:number
  noDataKm2?:number
  areaKm2?:number|Record<string,number>
  file:string
  sha256?:string
}
export interface WaterHistory {
  stages:WaterStage[]
  bed?:BoundaryAsset
  timeline?:string[]
  defaultStage?:string
  licenseUrl?:string
  licenseNote?:string
  credit:string
  license:string|{geometry:string; geometryUrl?:string}
  sources?:Array<{id?:string;name?:string;url?:string;accuracy?:string;locator?:string}>
  sourceUrl:string
  limitations:string[]
}
/** A file can present its largest extent first. The scrubber follows the source timeline. */
export function chronologicalHistory(value:WaterHistory):WaterHistory {
  const stages=new Map(value.stages.map(s=>[s.id,s]))
  if(!stages.size||stages.size!==value.stages.length||(value.defaultStage&&!stages.has(value.defaultStage)))
    throw RangeError('Invalid water history')
  const order=value.timeline
  if(!order)return value
  if(order.length!==stages.size||new Set(order).size!==order.length||order.some(id=>!stages.has(id)))
    throw RangeError('Invalid water timeline')
  return {...value,stages:order.map(id=>stages.get(id)!)}
}

export function mappedArea({areaKm2:a}:WaterStage) {
  return typeof a==='number'?a:a?.total??Object.values(a??{}).reduce((sum,v)=>sum+v,0)
}

export function stageLevel(stage:WaterStage,zh:boolean) {
  const metres=(n:number)=>(n>0?'+':'')+n+' m'
  if(stage.levelWestM!=null&&stage.levelEastM!=null&&stage.levelWestM!==stage.levelEastM)
    return (zh?'西 ':'W ')+metres(stage.levelWestM)+'  ·  '+(zh?'东 ':'E ')+metres(stage.levelEastM)
  return stage.levelM==null?'':metres(stage.levelM)
}

async function polygons(baseUrl:string,asset:Pick<WaterStage,'file'|'sha256'>,signal:AbortSignal,empty=false) {
  if(!safeRelativePath(asset.file))throw RangeError('Invalid shoreline path')
  const bytes=await fetchVerified({url:asset.file,sha256:asset.sha256},{baseUrl,signal,maximumBytes:4*1024*1024})
  const source=parseVerifiedJson<Polygons>(bytes)
  if(source.type!=='FeatureCollection'||!Array.isArray(source.features)||(!source.features.length&&!empty))
    throw RangeError('No shoreline features')
  const shape:Polygons={type:'FeatureCollection',features:source.features.map(feature=>{
    const {geometry}=feature
    if(!geometry||!['Polygon','MultiPolygon'].includes(geometry.type))throw RangeError('Unsupported shoreline')
    return {...feature,geometry:rewindForD3(geometry)}
  })}
  return {source,shape}
}

async function classes(baseUrl:string,bed:BoundaryAsset,stage:WaterStage,signal:AbortSignal):Promise<ClassifiedShore> {
  const {contextFile:file,contextSha256:sha256}=stage
  if(!file||!sha256||!bed.sha256||!stage.sha256)throw RangeError('Incomplete water classification')
  const [extent,context]=await Promise.all([polygons(baseUrl,bed,signal),polygons(baseUrl,{file,sha256},signal,true)])
  if(extent.shape.features.some(f=>f.properties?.layer!=='bed')||
    context.shape.features.some(f=>!['noData','seasonal','belowThreshold'].includes(f.properties?.layer)))
    throw RangeError('Unexpected survey layer')
  const layer=(key:string):Polygons=>({type:'FeatureCollection',features:context.shape.features.filter(f=>f.properties?.layer===key)})
  const traces=layer('belowThreshold')
  for(const f of traces.features) {
    const c=f.properties?.waterClass
    if((c!=='permanent'&&c!=='seasonal') || f.properties?.pixels!==stage.belowThresholdWater?.[c as 'permanent'|'seasonal']?.pixels)
      throw RangeError('Unknown water traces')
  }
  // Unknown pixels and below-threshold evidence cannot silently disappear.
  if((stage.noDataKm2??0)>0&&!context.shape.features.some(f=>f.properties?.layer==='noData'))
    throw RangeError('Missing no-data layer')
  for(const c of ['permanent','seasonal'] as const){
    const n=traces.features.filter(f=>f.properties?.waterClass===c).length
    if(n!==(stage.belowThresholdWater?.[c]?.pixels?1:0))throw RangeError('Inconsistent water traces')
  }
  return {bed:extent.shape,seasonal:layer('seasonal'),noData:layer('noData'),traces,
    originals:[...extent.source.features,...context.source.features]}
}

/** Optional water classes are never counted or drawn as the permanent outline.
 * Reference comparisons only need that outline and can omit the extra layers. */
export async function readShoreline(baseUrl:string,stage:WaterStage,signal:AbortSignal,bed?:BoundaryAsset) {
  const empty=stage.empty===true && stage.areaKm2===0 &&
    (stage.state==='no-water-observed'||stage.state==='seasonal-only'||stage.state==='insufficient')
  const [main,context]=await Promise.all([polygons(baseUrl,stage,signal,empty),
    bed ? classes(baseUrl,bed,stage,signal) : undefined])
  if(empty&&main.source.features.length)throw RangeError('Nonempty shoreline in an empty stage')
  if(context&&main.source.features.some(f=>f.properties?.layer!=='permanent'))throw RangeError('Unexpected permanent water layer')
  return {...main,context}
}

type Shore=Awaited<ReturnType<typeof readShoreline>>

export function surveyProbe(shore:Shore,point:[number,number],zh:boolean) {
  const c=shore.context
  if(!c)return
  if(geoContains(c.noData,point))return zh?'无有效观测':'No valid observation'
  for(const trace of c.traces.features)if(geoContains(trace,point)){
    const permanent=trace.properties?.waterClass==='permanent'
    return zh?'低于检出阈值 · '+(permanent?'常年水像元':'季节性水像元'):
      'Below threshold · '+(permanent?'permanent':'seasonal')+' water pixel'
  }
  if(geoContains(shore.shape,point))return zh?'常年水体':'Permanent water'
  if(geoContains(c.seasonal,point))return zh?'季节性水体':'Seasonal water'
  if(!geoContains(c.bed,point))return zh?'调查范围外':'Outside survey'
  return zh?'湖床内 · 无图示水体':'Within lakebed · no mapped water'
}

export function shoreExport(shore:Shore) {
  if(!shore.context)return shore.source
  // Retain the original geographic winding. The display copies are d3-wound.
  return {...shore.source,features:[...shore.source.features,...shore.context.originals]}
}

export function compareShorelines(current:Shore,reference?:Shore):Shoreline[] {
  const layers:Shoreline[]=[]
  const c=current.context
  if(c)layers.push(
    {geometry:c.bed,stroke:'#deceb5',fill:'#947356ca'},
    {geometry:c.seasonal,stroke:'transparent',fill:'#5eadd5'},
    {geometry:c.noData,stroke:'transparent',fill:'#9ba1aa'})
  if(c?.traces.features.length)layers.push({geometry:c.traces,stroke:'#dabe68',fill:'#f5dc83'})
  if(reference&&!c)layers.push({geometry:reference.shape,stroke:'transparent',fill:'#ca875342'})
  layers.push({geometry:current.shape,stroke:'#b9ffe9',fill:'#238a9dc9'})
  // Put the comparison shore above both fills, including when it lies entirely in the selected lake.
  if(reference)layers.push({geometry:reference.shape,stroke:'#f5bc8b',fill:'transparent'})
  return layers
}
