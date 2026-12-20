import {executionProfile} from '../src/core/executionProfile'
import {stepClimate,climateBudget,climateScenario,giantScenario,stepGiant,giantDiagnostics,stellarScenario,renderClimateGlobeDetailed,createClimateChemistry,illustrativeCarbonCycle,stepClimateChemistry} from '../src/simulation/climateSystem'
window.openOrbClimateLab=async ({scenario='earth',host='',hazeDepth,profile='realtime'}={})=>{
  const preset=executionProfile(profile).climate
  const dialog=document.createElement('dialog')
  dialog.style.cssText='padding:0;border:1px solid #324750;border-radius:18px;background:#071119;color:#e6f5fa;width:min(1100px,96vw);max-height:94dvh;overflow:auto;margin:auto'
  const shell=document.createElement('div'),root=shell.attachShadow({mode:'open'})
  dialog.append(shell)
  const zh=document.documentElement.lang.startsWith('zh')||(!document.documentElement.lang&&navigator.language.startsWith('zh'))
  const t=(a,b)=>zh?a:b
  const bodies={earth:t('地球','Earth'),titan:t('泰坦','Titan'),airless:t('无气岩星','Airless'),cryogenian:t('成冰纪','Cryogenian'),huronian:t('休伦冰期','Huronian'),lava:t('熔岩星','Lava'),gas:t('气态巨星','Gas giant'),ice:t('冰巨星','Ice giant'),star:t('恒星','Star')}
  const modes={surface:t('地貌','Surface'),temperature:t('温度','Temperature'),insolation:t('日照','Insolation'),cloud:t('云层','Clouds'),airSpeed:t('风场','Wind'),oceanSpeed:t('洋流','Currents'),iceMass:t('冰量','Ice mass'),vapor:t('蒸气','Vapor'),field:t('净热通量','Net flux')}
  const options=x=>Object.entries(x).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')
  root.innerHTML=`<style>
  *{box-sizing:border-box}section{font:14px/1.55 system-ui,sans-serif;color:#d8e6ed;background:radial-gradient(circle at 32% 48%,#183749,transparent 54%);padding:clamp(14px,3vw,34px)}
  header,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  header{border-bottom:1px solid #ffffff20;padding-bottom:16px}b{letter-spacing:2px;color:#83e6d0}h2{margin:4px 0;font-size:23px;font-weight:540}
  main{display:grid;grid-template-columns:minmax(0,1fr) minmax(275px,32%);align-items:center;gap:22px}
  aside{display:grid;gap:14px;padding-block:20px}canvas{display:block;width:100%;max-height:65vh;object-fit:contain;touch-action:none;cursor:grab}
  button,select,textarea{background:#122634;border:1px solid #385063;color:inherit;border-radius:9px;padding:10px;font:inherit}
  button,select,summary{cursor:pointer}button:hover,select:hover{border-color:#85d3d5}button.primary{color:#052328;background:#87e7cf;font-weight:650}
  small,summary,label{color:#abc3ce}output{font-variant-numeric:tabular-nums;color:#efffff}input{width:100%;accent-color:#8ee4cd}textarea{width:100%;height:160px;font:12px monospace}
  footer{border-top:1px solid #ffffff20;padding-top:15px}#stats{font:15px/2 monospace;white-space:pre-wrap}#err{color:#ffba95}
  @media(max-width:700px){main{display:block}canvas{max-height:44vh}aside{gap:8px}header{padding-bottom:8px}}
  </style><section><header><div><b>ORBCRAFT  /  <span id="host"></span></b><h2>${t('行星气候实验室','Planetary climate lab')}</h2></div><button id="close">${t('关闭','Close')} ×</button></header>
  <main><div><canvas width="560" height="560"></canvas><div class="row"><small>${t('拖动旋转','Drag to rotate')}</small><output id="legend"></output></div></div>
  <aside><div class="row"><select aria-label="Scenario" id="body">${options(bodies)}</select><select aria-label="Layer" id="mode">${options(modes)}</select></div>
  <div id="stats"></div><div id="controls"></div>
  <div class="row"><button id="go" class="primary">${t('运行','Run')}</button><button id="step">+1 ${t('步','step')}</button><button id="reset">${t('重置','Reset')}</button></div>
  <details><summary>${t('编辑全部物性和初值 · JSON','Edit all properties and state · JSON')}</summary><textarea spellcheck="false" aria-label="JSON"></textarea><button id="apply">${t('应用配置','Apply')}</button></details>
  <div id="err" role="alert"></div></aside></main>
  <footer><small>${t('合成地形 · 简化能量平衡实验，不代表观测或古地理复原。巨星和恒星显示发射层。','Synthetic terrain · reduced energy balance, not observations or a reconstruction. Giants and stars show emitting layers.')}</small></footer></section>`
  const $=sel=>root.querySelector(sel),canvas=$('canvas'),ctx=canvas.getContext('2d')
  $('#host').textContent=host
  $('#body').value=Object.hasOwn(bodies,scenario)?scenario:'earth'
  let world,state,fields,chem,budget,lon=0,lat=10,playing=false,frame=0,last=0,dragFrame=0
  const gas={co2:1,ch4:1}
  function chemistry(){
    chem=null
    if(!['earth','cryogenian','huronian'].includes($('#body').value))return
    chem=createClimateChemistry(illustrativeCarbonCycle())
    for(const key of ['co2','ch4'])chem.addExternal(key,chem.state().reservoirs[key]*(gas[key]-1))
  }
  function pause(){playing=false;$('#go').textContent=t('运行','Run');cancelAnimationFrame(frame)}
  function safe(fn){try{$('#err').textContent='';fn()}catch(e){pause();$('#err').textContent=e.message}}
  function render(size=560){
    const mode=$('#mode').value
    const {rgba,info}=renderClimateGlobeDetailed(world,state,{width:size,height:size,longitudeDeg:lon,latitudeDeg:lat,mode,
      cloud:fields.cloud,airEastMs:fields.airEastMs,airNorthMs:fields.airNorthMs,oceanEastMs:fields.oceanEastMs,oceanNorthMs:fields.oceanNorthMs,
      field:fields.netWm2,fieldLabel:'Net',fieldUnit:'W/m²',legend:mode!=='surface',vectors:mode==='airSpeed'?'air':mode==='oceanSpeed'?'ocean':'none',
      palette:$('#body').value==='star'?'inferno':'viridis'})
    if(canvas.width!==size)canvas.width=canvas.height=size
    ctx.putImageData(new ImageData(rgba,size,size),0,0)
    const b=budget,l=info.legend
    $('#legend').textContent=l?l.min.toFixed(1)+' – '+l.max.toFixed(1)+' '+l.unit:''
    $('#stats').textContent=(state.timeS/86400).toFixed(5)+' d   ·   '+b.meanK.toFixed(2)+' K\n'+fields.netMeanWm2.toFixed(2)+' W/m²    '+(world.giant?t('云柱 ','Cloud '):t('冰盖 ','Ice '))+(b.iceFraction*100).toFixed(1)+'%'
  }
  function update(){
    const externalWm2=chem?.forcingWm2()??0
    if(world.giant){
      const result=stepGiant(world,state,world.planet.maxStepS),diag=giantDiagnostics(world,state)
      const zero=new Float64Array(world.columns.length)
      fields={...result,diag,netWm2:result.netTopWm2,airNorthMs:zero,oceanEastMs:zero,oceanNorthMs:zero,
        airEastMs:zero.map((_,i)=>diag.jetMs[Math.floor(i/world.width)]),
        cloud:zero.map((_,i)=>1-Math.exp(-state.columns[i].ice/.05))}
    }else fields=stepClimate(world,state,world.planet.maxStepS,chem?()=>({externalWm2}):undefined)
    budget=world.giant?{meanK:fields.diag.effectiveK,iceFraction:fields.diag.cloudColumns}:climateBudget(world,state)
    redraw()
  }
  function redraw(){cancelAnimationFrame(dragFrame);dragFrame=0;render(playing&&profile==='realtime'?300:preset.frame)}
  function controls(){
    const p=world.planet,box=$('#controls');box.replaceChildren()
    for(const [name,obj,key,max] of [[t('恒星辐照 W/m²','Irradiance W/m²'),p.orbit,'solarConstantWm2',Math.max(100,2*p.orbit.solarConstantWm2)],
      [t('轴倾角 °','Obliquity °'),p.orbit,'obliquityDeg',180],
      ...(world.giant?[[t('内部热流 W/m²','Internal heat W/m²'),world.giant,'internalWm2',20],
        [t('霾吸收','Haze absorption'),world.giant.radiation,'hazeAbsorbTau',5]]:
        [[t('霾光学厚度','Haze depth'),p,'hazeDepth',5],
        [t('大气环流 m/s','Wind m/s'),p,'windMs',Math.max(100,2*Math.abs(p.windMs))],[t('洋流 m/s','Current m/s'),p,'currentMs',5]]),
      ...(chem?[['CO₂ ×',gas,'co2',8],['CH₄ ×',gas,'ch4',8]]:[])]){
      const label=document.createElement('label')
      label.innerHTML='<span class="row">'+name+'<output></output></span><input type="range">'
      const input=label.querySelector('input'),out=label.querySelector('output')
      input.min=key.endsWith('Ms')?-max:0;input.max=max;input.step=max/1000;input.value=obj[key];out.value=obj[key].toFixed(2)
      input.oninput=()=>{obj[key]=+input.value;out.value=obj[key].toFixed(2)}
      if(obj===gas)input.min=.01
      input.onchange=()=>safe(()=>{if(obj===gas)chemistry();update()});box.append(label)
    }
  }
  function reset(){
    pause()
    const kind=$('#body').value
    ;({world,state}=kind==='star'?stellarScenario(preset.width,preset.height):['ice','gas'].includes(kind)?giantScenario(kind,preset.giantWidth,preset.giantHeight,{levels:preset.levels}):climateScenario(kind,preset.width,preset.height))
    if(Number.isFinite(hazeDepth)&&kind===scenario)world.planet.hazeDepth=hazeDepth
    $('#mode').value=['star','gas','ice'].includes(kind)?'temperature':'surface'
    gas.co2=gas.ch4=1;chemistry();$('details').open=false;controls();update()
  }
  const step=()=>{if(chem)stepClimateChemistry(chem,fields.state,fields.dt,{world});state=fields.state;update()}
  function loop(now){if(!playing)return;safe(()=>{if(now-last>120){step();last=now}frame=requestAnimationFrame(loop)})}
  $('#go').onclick=()=>{if(playing){pause();safe(redraw)}else{playing=true;$('#go').textContent=t('暂停','Pause');frame=requestAnimationFrame(loop)}}
  $('#step').onclick=()=>{pause();safe(step)}
  $('#body').onchange=$('#reset').onclick=()=>safe(reset)
  $('#mode').onchange=()=>safe(redraw)
  $('details').ontoggle=()=>{if($('details').open){pause();$('textarea').value=JSON.stringify({world,state})}}
  $('#apply').onclick=()=>safe(()=>{
    const next=JSON.parse($('textarea').value)
    ;(next.world.giant?stepGiant:stepClimate)(next.world,next.state,next.world.planet.maxStepS)
    ;({world,state}=next);chem=null;controls();update()
  })
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove=e=>{
    if(!canvas.hasPointerCapture(e.pointerId))return
    lon-=e.movementX*.45;lat=Math.min(89,Math.max(-89,lat+e.movementY*.45))
    if(!dragFrame)dragFrame=requestAnimationFrame(()=>{dragFrame=0;safe(()=>render(profile==='offline'?preset.frame:280))})
  }
  canvas.onlostpointercapture=()=>safe(redraw)
  $('#close').onclick=()=>dialog.close()
  document.body.append(dialog)
  dialog.showModal();safe(reset)
  return new Promise(resolve=>dialog.onclose=()=>{pause();cancelAnimationFrame(dragFrame);dialog.remove();resolve()})
}
