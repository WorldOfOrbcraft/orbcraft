import type {WaterStage} from './shorelines'

const captions={
  'no-water-observed':['未见达到检出阈值的水体','No water body reached the detection threshold'],
  'seasonal-only':['仅有季节性水体','Seasonal water only'],
  'insufficient':['有效观测不足','Insufficient observations'],
  'permanent-water':['有常年水体','Permanent water observed'],
} as const

function traces(stage:WaterStage){
  const kept=stage.belowThresholdWater
  return (kept?.permanent?.pixels??0)+(kept?.seasonal?.pixels??0)
}

export function surveyCaption(stage:WaterStage,zh:boolean) {
  const caption=stage.state&&Object.hasOwn(captions,stage.state)?captions[stage.state][zh?0:1]:''
  const count=traces(stage)
  return count?caption+' · '+count+(zh?' 个零散水像元':' isolated water pixels'):caption
}

/** Annual classes may reflect sparse sampling, even when the spatial coverage is good. */
export function surveyCoverage(stage:WaterStage,zh:boolean) {
  const months=stage.monthlyObservation?.monthsObserved
  if(!months)return ''
  const coverage=stage.observedFraction
  const area=coverage!=null&&Number.isFinite(coverage)?(zh?'年图覆盖湖床 ':'Annual coverage ')+(100*coverage).toFixed(1)+'%'+(zh?'。':'. '):''
  const names='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
  const list=months.length?(zh?months.join('、')+' 月':months.map(m=>names[m-1]).join(', ')):(zh?'无':'none')
  return (area+(zh?'至少覆盖半个湖床的月份有 '+list+'。':'Months with at least 50% coverage · '+list+'. ')+
    (months.length<12?(zh?'年度分类仅依据有效观测。':'Annual classes reflect available observations only.'):'')).trim()
}

export function shoreLegend(stage:WaterStage,other:WaterStage|undefined,zh:boolean) {
  const entries:[string,string][]=[]
  if(stage.state){
    entries.push(['#deceb5',zh?'湖床范围':'Lakebed'])
    if(!stage.empty)entries.push(['#85eeda',zh?'常年水体':'Permanent water'])
    if(stage.seasonalWaterKm2)entries.push(['#5eadd5',zh?'季节性水体':'Seasonal water'])
    if(traces(stage))entries.push(['#f5dc83',zh?'低于阈值的水像元':'Water below threshold'])
    if(stage.noDataKm2)entries.push(['#9ba1aa',zh?'缺测':'No data'])
  }else entries.push(['#85eeda',zh?'所选阶段':'Selected stage'])
  if(other)entries.push(['#f5bc8b',stage.state?
    (other.dateLabel??other.id)+(other.empty?(zh?' 无常年水体':' · no permanent water'):(zh?' 常年水界':' · permanent outline')):
    zh?other.labelZh:other.labelEn])
  return entries
}
