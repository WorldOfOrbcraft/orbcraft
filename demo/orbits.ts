import {ellipticOrbit, groundIrradiance, stellarOccultation, surfaceObserver} from '../src/simulation/orbits'
import {advanceGravity, equilibriumTideM, type GravityBody} from '../src/simulation/gravity'
import {multipleScattering} from '../src/simulation/multiple'
import {sphericalScattering} from '../src/simulation/spherical'
import {tidalBasin} from './tidal-basin'
import type {OrbitVector} from '../src/simulation/orbits'

const planet = ellipticOrbit({semiMajorAxisM:1.5e11, eccentricity:0.02, mu:1.33e20, argumentOfPeriapsisDeg:180})
const moon = ellipticOrbit({semiMajorAxisM:3.7e8, eccentricity:0, mu:4e14})
const radius=6.4e6, planetMu=3.95e14, moonMu=5e12, starMu=1.33e20-planetMu
const atmosphere={radiusM:radius,heightM:80000,rayleighScaleM:8000,aerosolScaleM:1500,
  rayleighRGB:[5.8e-6,13.5e-6,33.1e-6] as const,aerosolPerM:0.000014,asymmetry:.76}
function difference(a:OrbitVector,b:OrbitVector):OrbitVector {
  return [a[0]-b[0],a[1]-b[1],a[2]-b[2]]
}
const p0=planet.at(0), origin:OrbitVector=[0,0,0]
const initial:GravityBody[]=[
  {mu:planetMu,positionM:origin,velocityMps:origin},
  {mu:starMu,positionM:difference(origin,p0.positionM),velocityMps:difference(origin,p0.velocityMps)},
  {mu:moonMu,...moon.at(0)}
]
// Fixed checkpoints on both sides of the epoch make seeks independent of playback order.
const checkpoints=new Map<number,GravityBody[]>([[0,initial]])
for (const step of [-120,120]) {
  let state=initial
  for (let i=1;i<=(step<0?720:360);i++) {
    state=advanceGravity(state,step)
    checkpoints.set(i*step,state)
  }
}
function positions(t:number, coupled:boolean) {
  if (!coupled) return [difference(origin,planet.at(t).positionM), moon.at(t).positionM]
  const time=Math.trunc(t/120)*120
  const [body,star,sat]=advanceGravity(checkpoints.get(time)!,t-time)
  return [difference(star.positionM,body.positionM),difference(sat.positionM,body.positionM)]
}
const root = document.querySelector('main')!
root.innerHTML = `
<header><span>ORBCRAFT　 /　 01</span><span>虚构星系　·　球形观测站</span></header>
<section>
 <div class="views">
  <canvas width="960" height="960" aria-label="以恒星为中心的局部天空，北向上，东向左"></canvas>
  <h2>近岸海盆 · <span id="water"></span></h2>
  <select id="layer" aria-label="海洋模型与深度">
    <option value="-1">二维 · 深度平均</option>
    <option value="0" selected>三维 · 0–100 m</option>
    <option value="1">三维 · 100–200 m</option>
    <option value="2">三维 · 200–300 m</option>
  </select>
  <canvas id="basin" width="600" height="360" aria-label="浅水模型潮位与流速，北向上，白框为观测站"></canvas>
  <p>白框为观测站。橙蓝表示海面高于或低于静水位，灰色为该层无水。箭头显示所选层水平流向，长度在 3.2 cm/s 时封顶。每格 60 km。三维模式加入分层、垂向混合和示意风场。</p>
 </div>
 <article>
  <small>ORBITAL LAB</small>
  <select id="model" aria-label="引力模型"><option value="three">三体引力</option><option value="two">独立二体</option></select>
  <button id="air" aria-pressed="true">大气开启</button>
  <select id="transport" aria-label="大气光路"><option value="sphere">球面追踪</option><option value="column">分层近似</option></select>
  <select id="orders" aria-label="散射阶数"><option value="1">单次散射</option><option value="4" selected>四阶散射</option><option value="8">八阶散射</option></select>
  <h1>日食观测台</h1>
  <p id="phase" aria-live="polite"></p>
  <dl>
   <div><dt>恒星遮挡面积</dt><dd id="cover"></dd></div>
   <div><dt>恒星高度</dt><dd id="alt"></dd></div>
   <div><dt>真空水平直射辐照度</dt><dd id="flux"></dd></div>
   <div><dt>星月角距</dt><dd id="gap"></dd></div>
   <div><dt>观测站到卫星中心</dt><dd id="distance"></dd></div>
   <div><dt>卫星相对二体的位置差</dt><dd id="offset"></dd></div>
   <div><dt>平衡潮位</dt><dd id="tide"></dd></div>
   <div><dt>海盆中心潮位</dt><dd id="level"></dd></div>
   <div><dt>海盆中心流速</dt><dd id="current"></dd></div>
   <div><dt>层顶垂直流速（向上为正）</dt><dd id="vertical"></dd></div>
   <div><dt>高阶散射占比（绿光）</dt><dd id="diffuse"></dd></div>
   <div><dt>恒星方向绿光透过率</dt><dd id="transmission"></dd></div>
  </dl>
  <label>观测纬度 <output id="lat"></output><input id="latitude" type="range" min="-45" max="45" step=".25" value="0"></label>
  <p>在赤道跳到零时刻，再向北移动观测站，看全食如何变为偏食。经度固定为 0°。</p>
 </article>
</section>
<footer>
 <label>距中心对齐 <output id="clock"></output><input id="time" type="range" min="-43200" max="43200" step="1" value="-3600"></label>
 <nav><button id="back">倒放</button><button id="pause">暂停</button><button id="play">正放</button><button id="zero">零时刻</button><button id="sunset">近黄昏</button>
 <select aria-label="播放速度"><option>60</option><option selected>300</option><option>1800</option></select> 倍</nav>
 <p>空格暂停或继续，J 反向，K 减速，L 加速。北向上，东向左。视野宽 1.6°。背景取视野中心散射，光晕仅作提示。海盆采用虚构水深和封闭边界，地平线按恒星中心判定。</p>
</footer>`
const get = (id:string) => document.getElementById(id)!
const slider = get('time') as HTMLInputElement
const latitude = get('latitude') as HTMLInputElement
const model = get('model') as HTMLSelectElement
const orders = get('orders') as HTMLSelectElement
const layer = get('layer') as HTMLSelectElement
const transport = get('transport') as HTMLSelectElement
const basin = (get('basin') as HTMLCanvasElement).getContext('2d')!
let historyKey='', drawBasin:ReturnType<typeof tidalBasin>
const speed = document.querySelector<HTMLSelectElement>('nav select')!
const ctx = document.querySelector('canvas')!.getContext('2d')!
function disk(x:number,y:number,r:number,fill:string|CanvasGradient) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(x,y,r,0,Math.PI*2)
  ctx.fill()
}
function render() {
  const t = slider.valueAsNumber
  const observe = surfaceObserver({periodS:86400,tiltDeg:23},t,[0,latitude.valueAsNumber],radius)
  const [starPos,moonPos]=positions(t,model.value==='three')
  const deviation=Math.hypot(...difference(moonPos,moon.at(t).positionM))
  get('offset').textContent=(deviation/1000).toFixed(2)+' km'
  const sun = observe(starPos), satellite = observe(moonPos)
  get('distance').textContent=(satellite.distanceM/1000).toFixed(1)+' km'
  const northAngle=latitude.valueAsNumber*Math.PI/180, spin=t*2*Math.PI/86400, tilt=23*Math.PI/180
  const y=Math.cos(northAngle)*Math.sin(spin), z=Math.sin(northAngle)
  const normal:OrbitVector=[Math.cos(northAngle)*Math.cos(spin),y*Math.cos(tilt)-z*Math.sin(tilt),y*Math.sin(tilt)+z*Math.cos(tilt)]
  const tide=equilibriumTideM(radius,planetMu/radius**2,normal,[{mu:starMu,positionM:starPos},{mu:moonMu,positionM:moonPos}])
  get('tide').textContent=tide.toFixed(3)+' m'
  const layered=Number(layer.value)>=0
  const key=latitude.value+model.value+layered
  if (key!==historyKey) {
    const coupled=model.value==='three'
    drawBasin=tidalBasin(latitude.valueAsNumber,radius,planetMu/radius**2,seconds=>{
      const [star,moon]=positions(seconds,coupled)
      return [{positionM:star,mu:starMu},{positionM:moon,mu:moonMu}]
    },layered)
    historyKey=key
  }
  const {level,speed:flow,vertical}=drawBasin(t,basin,Math.max(0,Number(layer.value)))
  get('vertical').textContent=vertical===null?'—':(vertical*1e6).toFixed(2)+' µm/s'
  get('water').textContent=get('level').textContent=(level*100).toFixed(2)+' cm'
  get('current').textContent=(flow*100).toFixed(2)+' cm/s'
  const event = stellarOccultation(sun,7e8,satellite,1.9e6)
  const {fraction,separationDeg:d,starRadiusDeg:r,moonRadiusDeg:s} = event
  const night = sun.altitudeDeg<=0
  const view=Math.max(0,sun.altitudeDeg)
  const {radiance,transmittance,byOrder}=get('air').getAttribute('aria-pressed')!=='true'
    ? {radiance:[0,0,0],transmittance:[1,1,1],byOrder:[]}
    : transport.value==='sphere'
      ? sphericalScattering(atmosphere,sun.altitudeDeg,view,0,{orders:Number(orders.value),paths:128,groundAlbedo:[.1,.1,.1]})
      : multipleScattering(atmosphere,sun.altitudeDeg,view,0,Number(orders.value))
  get('diffuse').textContent=radiance[1]>0 && fraction<1
    ? (100*(1-byOrder[0][1]/radiance[1])).toFixed(2)+' %':'—'
  get('transmission').textContent=night?'—':(100*transmittance[1]).toFixed(1)+' %'
  const sky=radiance.map(v=>Math.round(255*(1-Math.exp(-1.8*v*(1-fraction)))**(1/2.2)))
  ctx.canvas.style.backgroundColor='rgb('+sky.join(',')+')'
  const phase = night ? '恒星在地平线下' : fraction===1 ? '全食' :
    fraction===0 ? '无遮挡' : d+s<=r ? '环食' : '偏食'
  if (get('phase').textContent!==phase) get('phase').textContent = phase
  get('cover').textContent = night ? '—' : (100*fraction).toFixed(2)+' %'
  get('alt').textContent = sun.altitudeDeg.toFixed(2)+'°'
  get('flux').textContent = groundIrradiance(sun,3.8e26,fraction).toFixed(1)+' W/m²'
  get('gap').textContent = d.toFixed(3)+'°'
  get('lat').textContent = latitude.value+'°'
  get('clock').textContent = (t<0?'−':'+')+new Date(Math.abs(t)*1000).toISOString().slice(11,19)
  ctx.clearRect(0,0,960,960)
  ctx.strokeStyle='#213443'
  for(let i=0;i<=960;i+=96) {
    ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,960);ctx.moveTo(0,i);ctx.lineTo(960,i);ctx.stroke()
  }
  if (night) return
  const discRadius = 600*r
  const glow = ctx.createRadialGradient(480,480,discRadius,480,480,discRadius*2.6)
  glow.addColorStop(0,'#ffb75999');glow.addColorStop(1,'#ffb75900')
  disk(480,480,discRadius*2.6,glow)
  disk(480,480,discRadius,'rgb('+transmittance.map(v=>Math.round(255*Math.min(1,1.25*v**.45))).join(',')+')')
  // Project onto the tangent plane using the body's spin pole as north.
  if (d<1.5) {
    const [a,b,c] = sun.direction, [u,v,w] = satellite.direction
    const lat = latitude.valueAsNumber*Math.PI/180
    const h = Math.cos(lat), k = Math.sin(lat)
    const east = (h*c-k*b)*u+k*a*v-h*a*w
    const north = h*v+k*w-(h*b+k*c)*(a*u+b*v+c*w)
    const scale = 600*d/(Math.hypot(east,north)||1)
    disk(480-east*scale,480-north*scale,600*s,'#080f19')
  }
}
let frame = 0
let running = false, lastDirection = 1
function play(direction:number) {
  cancelAnimationFrame(frame)
  running = direction!==0
  if (running) lastDirection = direction
  let last = performance.now(), t = slider.valueAsNumber
  function tick(now:number) {
    t += direction*Number(speed.value)*Math.max(0,now-last)/1000
    last = now
    slider.value = String(t)
    render()
    if (Math.abs(t)<43200) frame = requestAnimationFrame(tick)
    else running = false
  }
  if (direction) frame = requestAnimationFrame(tick)
}
slider.oninput = () => {play(0);render()}
latitude.oninput = render
model.onchange = () => {play(0);render()}
orders.onchange = () => {play(0);render()}
layer.onchange = transport.onchange = () => {play(0);render()}
get('air').onclick = () => {
  play(0)
  const on=get('air').getAttribute('aria-pressed')!=='true'
  get('air').setAttribute('aria-pressed',String(on))
  orders.disabled=!on
  transport.disabled=!on
  get('air').textContent=on?'大气开启':'大气关闭'
  render()
}
get('sunset').onclick = () => {play(0);slider.value='21200';render()}
get('zero').onclick = () => {play(0);slider.value='0';render()}
get('play').onclick = () => play(1)
get('back').onclick = () => play(-1)
get('pause').onclick = () => play(0)
document.addEventListener('keydown',e => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement || (e.code==='Space' && e.target instanceof HTMLButtonElement)) return
  switch(e.code) {
    case 'Space': play(running ? 0 : lastDirection); break
    case 'KeyJ': play(-lastDirection); break
    case 'KeyK': speed.selectedIndex = Math.max(0,speed.selectedIndex-1); break
    case 'KeyL': speed.selectedIndex = Math.min(speed.length-1,speed.selectedIndex+1); break
    default: return
  }
  e.preventDefault()
})
document.addEventListener('visibilitychange',()=>{if(document.hidden) play(0)})
render()
