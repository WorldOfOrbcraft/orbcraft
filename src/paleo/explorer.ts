import {atlasJson,createEarthAtlas,epochCaption,type EpochSettings,type TerrainEpoch,type EarthRaster,type EpochManifest} from './atlas'
import {atlasControls,type AtlasMode} from './controls'
import {waterScene} from './scenes'
import {nearestShelfIndex} from './shelfAges'
import {checkShelves,loadShelf,shelfCoast,type ShelfImage,type ShelfManifest,type ShelfSeries} from './shelves'
import {geoContains} from 'd3-geo'
import {modernLocator,type LocatorImage} from './locator'
import {createAtlasGlobe} from './globe'
import {exportRequest} from './export'
import {nearestTerrainEpoch} from '../terrain/epochs'
import {basinCell,type BasinAsset} from '../terrain/basins'
import {shoreLegend,surveyCaption,surveyCoverage} from './waterSurvey'
import {shoreExport,surveyProbe,chronologicalHistory,mappedArea,compareShorelines,readShoreline,stageLevel,type WaterHistory} from './shorelines'

export type {AtlasMode, EpochSettings}

export interface PaleoExplorerOptions {
  /** Pack root containing epochs/, shelves/ and the registered basin histories. */
  baseUrl:string
  lang?:'zh'|'en'
  worker?:()=>Worker
  series?:AtlasMode
  /** A region id from shelves/manifest.json, e.g. beringia. */
  region?:string
  /** Exact water-history stage id for the initial series. An unknown id is an error. */
  stage?:string
  /** Localized text about how the host selected the opening stage. Hidden on other stages or regions. */
  initialNotice?:string
  yearsBP?:number
  waterOffset?:number
  onPick?:(settings:EpochSettings)=>void|Promise<void>
  /** Called in the button gesture, before starting a potentially slow contour export. */
  beforeSave?:(kind:'svg'|'geojson')=>void|Promise<void>
  /** An isolated desktop host can override native browser downloads. */
  save?:(name:string,data:string,type:string)=>void|Promise<void>
  signal?:AbortSignal
}

interface DrawdownAtlas extends BasinAsset {credit:string;sourceUrl:string;scenarioUrl:string;warning:string}

function download(name:string,data:string,type:string) {
  const a=document.createElement('a')
  const url=URL.createObjectURL(new Blob([data],{type}))
  a.href=url;a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}

const metres=(n:number)=>Math.round(n).toLocaleString('en-US')+' m'
const number=(n:number)=>Math.round(n).toLocaleString('en-US')
const area=(km2:number)=>number(km2)+' km²'
const classArea=(km2:number)=>km2.toLocaleString('en-US',{maximumFractionDigits:2})+' km²'
const globalModel=(mode:AtlasMode)=>mode==='scotese'||mode==='paleomist'

/** Open a self-contained atlas. Large grids, model-specific coastlines and exports are loaded on demand.
 * Resolves after dismissing the dialog. No mutation of host time, camera or catalogue. */
export function openPaleoExplorer(options:PaleoExplorerOptions):Promise<void> {
  if(options.signal?.aborted)return Promise.resolve()
  const base=new URL(options.baseUrl.replace(/\/?$/,'/'),document.baseURI).href
  const lang=options.lang??(document.documentElement.lang.startsWith('zh')?'zh':'en')
  const zh=lang==='zh'
  const ui=atlasControls(zh)
  const {host,dialog,t,button,field,el,scrub,frames,status,locality,reference}=ui
  document.body.append(host)
  dialog.showModal()
  const atlas=createEarthAtlas(options.worker)
  const globe=createAtlasGlobe(el('#map'),sample)
  const save=options.save??download
  let mode:AtlasMode=options.series??'scotese', alive=true, timer:ReturnType<typeof setTimeout>|undefined
  let session=new AbortController(), task=new AbortController(), point:[number,number]|null=null
  let catalogue:EpochManifest|undefined,epochs:TerrainEpoch[]=[],history:WaterHistory|undefined,asset:DrawdownAtlas|undefined
  let frame:TerrainEpoch|undefined, raster:EarthRaster|undefined, vector:string|undefined,filename=''
  let west=-850,east=-1700,offset=Number.isFinite(options.waterOffset)?Math.max(-200,Math.min(200,options.waterOffset!)):0
  const names={scotese:'PALEOMAP · PaleoDEM',paleomist:'PaleoMIST 1.0',shelves:'SLW140 · 2021',mediterranean:'NOAA · ETOPO 2022'}
  let sourceName='', shelfId=options.region
  let shelves:ShelfManifest|undefined, series:ShelfSeries|undefined, shelf:ShelfImage|undefined
  let referenceIndex:number|undefined
  type Shore=Awaited<ReturnType<typeof readShoreline>>
  let lake:{current:Shore; comparison?:Shore}|undefined,locator:LocatorImage|undefined
  let backdrop:AbortController|undefined
  const locatorNote=el('#locator-note')
  function paintLake(){
    if(!lake)return
    const contour=compareShorelines(lake.current,lake.comparison)
    globe.show(field('locator').checked?locator:undefined,contour)
  }
  function locate(){
    backdrop?.abort()
    locatorNote.hidden=true
    if(!field('locator').checked||!waterScene(mode)){paintLake();return}
    const ctl=backdrop=new AbortController()
    const reveal=()=>{
      if(!locator||ctl.signal.aborted)return
      locatorNote.textContent=t('现代地形参照','Present-day relief')+' · NOAA ETOPO 2022 · '+locator.arcSeconds+'″'
      locatorNote.hidden=false
      paintLake()
    }
    if(locator){reveal();return}
    void modernLocator(base+'reference/',mode,ctl.signal).then(image=>{
      if(ctl.signal.aborted)return
      locator=image;reveal()
    },()=>{
      if(ctl.signal.aborted)return
      locatorNote.textContent=t('现代地形参照不可用','Present-day relief unavailable')
      locatorNote.hidden=false
    })
  }
  const ages=(n:number)=>n===0?t('现代基准','Present'):number(n)+t(' 年前',' yr BP')
  const classes=[t('陆地','Land'),t('浅海','Shelf sea'),t('深海','Deep sea'),t('无数据','No data')]
  const preset:[number,number,string][]=[
    [0,0,t('现代基准','Present')],[-850,-1700,t('西 −850 / 东 −1700','W −850 / E −1700')],
    [-850,-2100,t('西 −850 / 东 −2100','W −850 / E −2100')],[-5500,-5500,t('假设全干','Hypothetical dry bed')],
  ]
  const selected:Partial<Record<AtlasMode,number>>={mediterranean:1}
  function sample(next:[number,number]|null){
    point=next
    const probe=el('#probe')
    if(!next){probe.textContent='';return}
    const [lon,lat]=next
    let value=Math.abs(lat).toFixed(2)+'°'+(lat<0?'S':'N')+'  '+Math.abs(lon).toFixed(2)+'°'+(lon<0?'W':'E')
    if(raster){
      const i=basinCell(raster,lon,lat)
      if(i>=0&&raster.heights[i]!==-32768){
        const h=raster.heights[i],ice=raster.ice?.[i]??0
        value+='\n'+t('高程 ','Relief ')+metres(h)
        if(ice>=1)value+=' · '+t('冰厚 ','Ice ')+metres(ice)
        const zone=raster.zones?.[i]
        if(zone)value+=' · '+(zone===1?t('西盆地','West'):t('东盆地','East'))
        const level=zone?(zone===1?west:east):offset
        if(raster.water[i]&&(!raster.zones||zone))value+='\n'+t('水深 ','Water ')+metres(level-h)
        if(raster.exposed?.[i])value+='\n'+t('露出水面 ','Exposed ')+metres(h-level)
      }
    }
    if(shelf&&series){
      const i=basinCell(shelf,lon,lat)
      if(i>=0){
        const v=shelf.classes[i]
        value+='\n'+classes[v]
        if(v!==3&&series.present(i)!==v)value+=t(' → 现代',' → Today ')+classes[series.present(i)]
      }
    }
    if(lake){
      const now=geoContains(lake.current.shape,next)
      const prior=lake.comparison&&geoContains(lake.comparison.shape,next)
      const category=surveyProbe(lake.current,next,zh)
      if(category)value+='\n'+category+(prior===undefined?'':'\n'+(prior?t('对照期常年水体内','In reference permanent water'):t('对照期常年水界外','Outside reference permanent water')))
      else value+='\n'+(prior===undefined?(now?t('水域内','Inside outline'):t('水域外','Outside outline')):
        now?(prior?t('两期水域轮廓内','Inside both outlines'):t('仅在所选水域轮廓内','Selected outline only')):
          prior?t('仅在对照水域轮廓内','Reference outline only'):t('两期水域外','Outside both outlines'))
    }
    probe.textContent=value
  }
  const enable=(active:boolean)=>{button('pick').disabled=button('save').disabled=!active}
  function busy(){
    enable(false);status(t('读取模型…','Reading model…'))
    raster=undefined;shelf=undefined;lake=undefined;vector=undefined;frame=undefined;el('#measures').textContent=''
    sample(point)
  }
  function fail(error:unknown,signal:AbortSignal){
    if(!alive||signal.aborted)return
    status(t('读取失败 · ','Could not load · ')+(error instanceof Error?error.message:String(error)),true)
  }
  function show(r:EarthRaster,complete:boolean) {
    raster=r;globe.show(r);sample(point)
    status((complete?'':t('预览 · ','Preview · '))+r.width+' × '+r.height+' · '+(3600*(r.bounds[2]-r.bounds[0])/r.width).toFixed(0)+'″')
    enable(complete)
  }
  const initialNote=el('#initial-note')
  initialNote.textContent=options.initialNotice?.trim()??''
  let opening:{index:number;region?:string}|undefined
  function updateSelection(index:number) {
    if(mode==='mediterranean'&&frames.length>preset.length)frames.remove(preset.length)
    selected[mode]=index
    frames.selectedIndex=index;scrub.value=String(index)
    ui.stageLabel(frames)
    const region=mode==='shelves'?shelfId:undefined
    const initial=mode===(options.series??'scotese')
    if(initial&&!opening&&(!options.region||options.region===region))opening={index,region}
    initialNote.hidden=!initial||!initialNote.textContent||opening?.index!==index||opening.region!==region
    button('prev').disabled=index===0
    button('next').disabled=index===frames.length-1
    el('#readout').textContent=(index+1)+' / '+frames.length
    scrub.setAttribute('aria-valuetext',frames.options[index]?.text||'')
  }

  async function drawEpoch(index:number,signal:AbortSignal,fast:boolean){
    const next=epochs[index]
    if(!next)return
    const title=epochCaption(next,lang),mist=mode==='paleomist'
    frame=next;filename=next.id+'-water-'+offset
    ui.heading.textContent=el('#readout').textContent=title
    el('#why').textContent=mist?t('地表高程已含接地冰。调整水位可以观察陆桥与海岸变化。','Relief includes grounded ice. Adjust sea level to reveal land bridges and changing coasts.'):
      t('按档案名义年代切换重建。0.1° 是文件格距，古地理解释尺度约为 1°。','Snapshots use archive ages. The 0.1° grid carries a reconstruction described at 1° scale.')
    const explanation=mist?t('水位相对这一帧的海面。以大洋种子计算连通水域。','Water offsets are relative to the model sea surface. Ocean masks use connectivity to ocean seeds.'):
      t('以下保留文件名与原始说明中的年代。坐标使用当时的板块重建，负地势按水域显示。','Archive and internal ages are retained below. Coordinates follow the reconstructed plates. Negative relief is shaded as water.')
    ui.sources(next.credit,explanation+'\n\n'+next.ageNote,[[sourceName,next.sourceUrl],[next.license,'https://creativecommons.org/licenses/by/4.0/']])
    const request={kind:'epoch' as const,base:base+'epochs/',frame:next,waterOffset:offset}
    if(fast){
      const small=await atlas.paint({...request,targetWidth:361},signal)
      signal.throwIfAborted()
      show(small,false)
    }
    const large=await atlas.paint({...request,targetWidth:Infinity},signal)
    signal.throwIfAborted()
    show(large,true)
  }
  async function drawLab(signal:AbortSignal) {
    if(!asset)return
    ui.heading.textContent=t('地中海降水位','Mediterranean drawdown')
    el('#readout').textContent=west+' / '+east+' m'
    filename='mediterranean-'+west+'-'+east
    el('#why').textContent=t('在现代海床上封闭海峡，分别降低两盆水位。全干是极端假设。','Close straits on the modern seabed and lower each basin independently. Complete drying is hypothetical.')
    ui.sources(asset.credit,asset.warning+'\n\n'+t('采用四邻域和人工门线。论文推断西盆地约降 850 米，东盆地约降 1700–2100 米。面积只统计两盆地。','Four-neighbour connectivity with explicit gates. The study infers falls of ~850 m in the west and 1700–2100 m in the east. Areas count only the two basins.'),
      [['ETOPO',asset.sourceUrl],['Aloisi et al. · 2024',asset.scenarioUrl]])
    const next=await atlas.paint({kind:'basin',base:base+'mediterranean/',asset,levels:[west,east]},signal)
    signal.throwIfAborted()
    const m=next.measures!
    const total=m.reduce((a,b)=>a+b.areaM2,0)
    const dry=m.reduce((a,b)=>a+b.exposedM2,0)
    const volume=m.reduce((a,b)=>a+b.volumeM3,0)
    el('#measures').textContent=t('水域 ','Water ')+area(total/1e6)+'\n'+t('露出海床 ','Exposed ')+area(dry/1e6)+' · '+(dry*100/(dry+total)).toFixed(1)+'%\n'+t('余水 ','Remaining ')+number(volume/1e9)+' km³'
    show(next,true)
  }

  async function drawShelf(index:number){
    const m=shelves!, current=series!, region=current.region, year=m.yearsBP[index]
    const paint=current.paint(index,field('compare').checked)
    shelf=paint
    filename=region.id+'-'+year+'bp'
    ui.heading.textContent=el('#readout').textContent=ages(year)
    el('#why').textContent=t(region.noteZh,region.noteEn)+' '+t('每 500 年一帧。浅海与深海以 140 米为界。','Frames every 500 years. The shallow and deep classes split at 140 m.')
    ui.sources(m.credit+' · '+m.license,t('本区来自原始海陆分类格网，保留原始格距。数值为图框内的球面面积。海陆边界不表示冰盖位置、可通行性或具体淹没日期。','Native land and sea cells. Spherical areas are for this window. Boundaries do not establish ice cover, passability or exact flood dates.')+
      '\n\n'+m.sources[index].member,[[sourceName,m.sourceUrl],['De Groeve et al. · 2022',m.articleUrl],[m.license,m.licenseUrl]])
    const legend:[string,string][]=[['#909d7c',classes[0]],['#276a7d',classes[1]],['#0d3048',classes[2]]]
    if(field('compare').checked&&paint.exposedKm2>0)legend.push(['#e4b97e',t('今已没入海中','Now submerged')])
    ui.legend(legend)
    el('#measures').textContent=t('区内陆地 ','Land in window ')+area(paint.landKm2)+'\n'+t('其中今为海域 ','Now submerged ')+area(paint.exposedKm2)
    globe.show(paint)
    sample(point)
    status(paint.width+' × '+paint.height+' · '+m.arcSeconds+'″ · '+(index+1)+' / '+m.yearsBP.length)
    enable(true)
  }

  async function drawStage(index:number,signal:AbortSignal) {
    const source=history!
    const scene=waterScene(mode)!,stage=source.stages[index]
    const ref=referenceIndex!=null&&referenceIndex!==index?referenceIndex:index===0?1:0
    const other=field('compare').checked?source.stages[ref]:undefined
    reference.hidden=!other
    if(other){
      for(const option of reference.options)option.disabled=Number(option.value)===index
      reference.value=String(ref);ui.stageLabel(reference)
    }
    const sub=base+mode+'/'
    filename=stage.id
    const interval=stage.ageRangeBP
    ui.heading.textContent=stage.dateLabel?stage.dateLabel:interval&&interval[0]!==interval[1]?
      number(interval[0])+'–'+ages(interval[1]):stage.ageMa==null?(scene.experiment?t('水位实验','Level experiment'):t('未定年','Undated')):
      stage.ageMa<1?ages(Math.round(stage.ageMa*1e6)):stage.ageMa+' Ma'
    el('#readout').textContent=stageLevel(stage,zh)||stage.dateLabel||String(index+1)
    const tyrrhenian=(stage as {levelTyrrhenianM?:number}).levelTyrrhenianM
    el('#why').textContent=[surveyCoverage(stage,zh),t(...scene.note)].filter(Boolean).join(' ')
    const licence=typeof source.license==='string'?source.license:source.license.geometry
    const record=stage.source&&Array.isArray(source.sources)?source.sources.find(s=>s.id===stage.source):undefined
    const url=record?.url??source.sourceUrl
    const licenseUrl=source.licenseUrl??(typeof source.license==='string'?undefined:source.license.geometryUrl)??(/^CC0/.test(licence)?'https://creativecommons.org/publicdomain/zero/1.0/':'https://creativecommons.org/licenses/by/4.0/')
    ui.sources(source.credit+' · '+licence,[stage.ageNote,zh&&stage.levelNoteZh||stage.levelNote,record?.locator,record?.accuracy,...source.limitations,source.licenseNote].filter(Boolean).join('\n\n'),
      [[record?.name??sourceName,url],[licence,licenseUrl]])
    const [current,comparison]=await Promise.all([readShoreline(sub,stage,signal,source.bed),other&&readShoreline(sub,other,signal)])
    signal.throwIfAborted()
    const total=mappedArea(stage)
    const delta=other?total-mappedArea(other):undefined
    const variant=tyrrhenian??current.source.features.find(f=>f.properties?.basin==='tyrrhenian')?.properties?.levelM
    const amount=stage.state?classArea:area
    el('#measures').textContent=[stage.state?surveyCaption(stage,zh):total?t('图示水域 ','Mapped water ')+amount(total):'',
      delta===undefined?'':t('与对照相比 ','vs reference ')+(delta>0?'+':'')+amount(delta),variant!=null?(t('第勒尼安海 ','Tyrrhenian ')+metres(variant)):'',
      stage.permanentClassKm2==null?'':t('常年水体 ','Permanent ')+classArea(stage.permanentClassKm2),
      stage.seasonalWaterKm2==null?'':t('季节性水体 ','Seasonal ')+classArea(stage.seasonalWaterKm2),
      stage.noDataKm2==null?'':t('缺测 ','No data ')+classArea(stage.noDataKm2),
      stage.filledHolesKm2==null?'':t('制图填补 ','Filled holes ')+classArea(stage.filledHolesKm2)].filter(Boolean).join('\n')
    ui.legend(shoreLegend(stage,other,zh))
    lake={current,comparison};paintLake();sample(point)
    vector=JSON.stringify({...shoreExport(current),attribution:source.credit,license:licence,licenseUrl,licenseNote:source.licenseNote,source:url,sourceRecord:record,stage,limitations:source.limitations})
    const kind=stage.kind==='observed-outline'?t('实测古岸线','Surveyed palaeoshore'):
      stage.kind==='model-reconstruction'?t('模型重建','Model reconstruction'):
      stage.kind==='modern-reference'?t('现代对照','Modern reference'):
      scene.observation?t('卫星观测','Satellite observations'):
      scene.experiment?t('现代地形','Modern relief'):t('重建岸线','Reconstruction')
    status(kind+' · '+(stageLevel(stage,zh)||(scene.observation?t('年度分类','Annual classes'):t('分期水域','Stage extent'))))
    enable(true)
  }
  function refresh(index:number,quick=false,keepLevels=false) {
    clearTimeout(timer)
    task.abort();task=new AbortController()
    const {signal}=task
    if(!frames.length)return
    busy()
    if(index>=0)updateSelection(index)
    if(mode==='mediterranean'&&!keepLevels){
      [west,east]=preset[index];ui.scale(west,east,offset)
    }
    const run=()=>void (globalModel(mode)?drawEpoch(index,signal,!keepLevels):
      mode==='mediterranean'?drawLab(signal):mode==='shelves'?drawShelf(index):drawStage(index,signal)).catch(error=>fail(error,signal))
    if(quick&&mode!=='shelves')timer=setTimeout(run,75)
    else run()
  }
  async function select(next:AtlasMode) {
    clearTimeout(timer)
    session.abort();task.abort();session=new AbortController()
    const {signal}=session
    backdrop?.abort();locator=undefined
    mode=next;history=undefined;epochs=[];asset=undefined;series=undefined;referenceIndex=undefined;point=null
    busy();globe.show();ui.show(mode,!!options.onPick)
    const scene=waterScene(mode)
    sourceName=scene?.by??names[mode as keyof typeof names]
    el('#eyebrow').textContent=sourceName
    ui.scale(west,east,offset)
    globe.focus(scene?.focus??(mode==='mediterranean'?{longitude:15,latitude:37,span:51}:{longitude:9,latitude:23}))
    frames.replaceChildren();ui.stageLabel(frames);scrub.disabled=frames.disabled=button('prev').disabled=button('next').disabled=true
    el('#readout').textContent=''
    try {
      let labels:string[],index=selected[mode]??0
      if(globalModel(mode)) {
        const all=catalogue??await atlasJson<EpochManifest>(base,'epochs/manifest.json',signal)
        signal.throwIfAborted()
        catalogue=all
        epochs=all.frames.filter(e=>e.series===mode).sort((a,b)=>b.yearsBP-a.yearsBP)
        if(!epochs.length)throw Error('No model frames')
        if(selected[mode]===undefined) {
          const requested=mode===options.series?options.yearsBP:undefined
          const age=requested??(mode==='scotese'?100_000_000:20_000)
          const closest=nearestTerrainEpoch(epochs,mode,age)
          index=closest?epochs.indexOf(closest):age>epochs[0].yearsBP?0:epochs.length-1
        }
        labels=epochs.map(e=>epochCaption(e,lang))
        ui.legend([['#3fb6bd',t('水域','Water')],['#9eac72',t('陆地','Land')],['#eaf4f7',mode==='paleomist'?t('接地冰','Grounded ice'):t('高地','Highlands')]])
      }else if(mode==='shelves'){
        const m=shelves??checkShelves(await atlasJson<ShelfManifest>(base,'shelves/manifest.json',signal))
        signal.throwIfAborted()
        shelves=m
        const region=shelfId?m.regions.find(r=>r.id===shelfId):m.regions[0]
        locality.replaceChildren(...m.regions.map(r=>new Option(t(r.zh,r.en),r.id)))
        locality.disabled=false
        if(!region){locality.selectedIndex=-1;throw Error(t('区域不在图集中','Unknown shelf region'))}
        locality.value=shelfId=region.id
        globe.focus({longitude:region.focus[0],latitude:region.focus[1],bounds:region.bounds})
        const data=await loadShelf(region,{baseUrl:base+'shelves/',signal})
        signal.throwIfAborted()
        series=data
        index=selected.shelves??nearestShelfIndex(Number.isFinite(options.yearsBP)&&options.series==='shelves'?options.yearsBP!:20000,m.yearsBP)
        labels=m.yearsBP.map(ages)
      }else if(mode==='mediterranean'){
        const regional=await atlasJson<DrawdownAtlas>(base,'mediterranean/manifest.json',signal)
        signal.throwIfAborted()
        asset=regional;labels=preset.map(p=>p[2])
        ui.legend([['#3fb6bd',t('水域','Water')],['#dfb788',t('露出海床','Exposed bed')],['#9eac72',t('陆地','Land')]])
      }else{
        locate()
        const events=await atlasJson<WaterHistory>(base,mode+'/index.json',signal)
        signal.throwIfAborted()
        history=chronologicalHistory(events)
        if(selected[mode]===undefined){
          const requested=mode===options.series?options.stage:undefined
          const id=requested??history.defaultStage??waterScene(mode)?.initialStage
          if(id!==undefined){
            const found=history.stages.findIndex(s=>s.id===id)
            if(found<0&&requested!==undefined)throw new RangeError(t('此数据包没有指定的水域阶段。','This water stage is absent from the pack.'))
            if(found>=0)index=found
          }
        }
        labels=history.stages.map(stage=>zh?stage.labelZh:stage.labelEn)
        reference.replaceChildren(...labels.map((title,i)=>new Option(title,String(i))))
      }
      frames.replaceChildren(...labels.map((title,i)=>new Option(title,String(i))))
      scrub.max=String(labels.length-1)
      scrub.disabled=frames.disabled=false
      refresh(index,false,mode==='mediterranean')
      if(mode==='mediterranean')syncLab()
    }catch(e){fail(e,signal)}
  }
  function syncLab(){
    const index=preset.findIndex(([w,e])=>w===west&&e===east)
    if(index>=0)updateSelection(index)
    else{
      const label=t('自定水位','Custom levels')
      if(frames.length===preset.length){
        const custom=new Option(label,'custom')
        custom.disabled=true
        frames.add(custom)
      }
      frames.value='custom';ui.stageLabel(frames);initialNote.hidden=true
      el('#readout').textContent=west+' / '+east+' m'
      scrub.setAttribute('aria-valuetext',label)
    }
  }
  async function output(){
    const {signal}=task
    const current=raster,coast=shelf
    const name=filename
    const was=el('#status').textContent!
    try {
      enable(false)
      if(options.beforeSave)await options.beforeSave(vector||coast?'geojson':'svg')
      signal.throwIfAborted()
      if(coast)await save(name+'.geojson',JSON.stringify(shelfCoast(shelves!,series!.region,coast)),'application/geo+json')
      else if(vector) await save(name+'.geojson',vector,'application/geo+json')
      else if(current){
        status(t('绘制等高线…','Tracing contours…'))
        const basis=frame?frame.ageNote+' · Δ '+offset+' m · '+frame.sourceUrl:asset!.warning+' '+west+' / '+east+' m · '+asset!.sourceUrl
        const request=exportRequest(current,ui.heading.textContent!,el('#credit').textContent!,basis)
        const data=await atlas.exportSvg(request,signal)
        signal.throwIfAborted()
        await save(name+'.svg',data,'image/svg+xml')
      }
      if(!signal.aborted)status(was)
    }catch(error){fail(error,signal)}
    finally{if(!signal.aborted)enable(true)}
  }
  button('close').onclick=()=>dialog.close()
  button('retry').onclick=()=>void select(mode)
  button('save').onclick=()=>void output()
  button('pick').onclick=async()=>{
    const {signal}=task
    if(!frame||!options.onPick)return
    enable(false)
    try{await options.onPick({frame:frame.id,waterOffset:offset});if(!signal.aborted)dialog.close()}
    catch(error){if(!signal.aborted)enable(true);fail(error,signal)}
  }
  const move=(by:number)=>{const i=Number(scrub.value)+by;if(i>=0&&i<=Number(scrub.max)&&!scrub.disabled)refresh(i)}
  button('prev').onclick=()=>move(-1);button('next').onclick=()=>move(1)
  scrub.oninput=()=>refresh(scrub.valueAsNumber,true)
  locality.onchange=()=>{
    if(mode==='shelves'){shelfId=locality.value;void select('shelves')}
    else if(waterScene(locality.value))void select(locality.value as AtlasMode)
  }
  reference.onchange=()=>{referenceIndex=Number(reference.value);refresh(frames.selectedIndex)}
  frames.onchange=()=>refresh(frames.selectedIndex)
  button('minus').onclick=()=>globe.zoom(.65)
  button('plus').onclick=()=>globe.zoom(1.55)
  button('home').onclick=()=>globe.home()
  button('grid').onclick=()=>{
    const b=button('grid'),state=b.getAttribute('aria-pressed')!=='true'
    b.setAttribute('aria-pressed',String(state));globe.grid(state)
  }
  field('locator').onchange=locate
  field('compare').onchange=()=>refresh(frames.selectedIndex)
  for(const input of ui.levels)input.oninput=()=>{
    ;[offset,west,east]=ui.levels.map(el=>el.valueAsNumber)
    ui.scale(west,east,offset)
    refresh(mode==='mediterranean'?-1:frames.selectedIndex,true,true)
    if(mode==='mediterranean')syncLab()
  }
  button('baseline').onclick=()=>{
    if(mode==='mediterranean')refresh(0)
    else{offset=0;ui.scale(west,east,offset);refresh(frames.selectedIndex,false,true)}
  }
  button('maximum').onclick=()=>refresh(2)
  button('dry').onclick=()=>refresh(3)
  for(const b of dialog.querySelectorAll<HTMLButtonElement>('[data-mode]'))b.onclick=()=>void select(b.dataset.mode as AtlasMode)
  dialog.onkeydown=e=>{
    e.stopPropagation()
    if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();move(e.key==='ArrowLeft'?-1:1)}
  }
  dialog.onkeyup=e=>e.stopPropagation()
  const abort=()=>dialog.close()
  options.signal?.addEventListener('abort',abort,{once:true})
  void select(mode)
  return new Promise(resolve=>{
    dialog.onclose=()=>{
      alive=false;clearTimeout(timer);backdrop?.abort();session.abort();task.abort();options.signal?.removeEventListener('abort',abort)
      globe.dispose();atlas.dispose();host.remove();resolve()
    }
  })
}
