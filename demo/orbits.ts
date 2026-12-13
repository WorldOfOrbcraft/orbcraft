import {ellipticOrbit, groundIrradiance, stellarOccultation, surfaceObserver} from '../src/simulation/orbits'

const planet = ellipticOrbit({semiMajorAxisM:1.5e11, eccentricity:0.02, mu:1.33e20, argumentOfPeriapsisDeg:180})
const moon = ellipticOrbit({semiMajorAxisM:3.7e8, eccentricity:0, mu:4e14})
const root = document.querySelector('main')!
root.innerHTML = `
<header><span>ORBCRAFT　 /　 01</span><span>虚构星系　·　球形观测站</span></header>
<section>
 <canvas width="960" height="960" aria-label="以恒星为中心的局部天空，北向上，东向左"></canvas>
 <article>
  <small>ORBITAL LAB　 /　 双体轨道</small>
  <h1>日食观测台</h1>
  <p id="phase" aria-live="polite"></p>
  <dl>
   <div><dt>恒星遮挡面积</dt><dd id="cover"></dd></div>
   <div><dt>恒星高度</dt><dd id="alt"></dd></div>
   <div><dt>水平直射辐照度</dt><dd id="flux"></dd></div>
   <div><dt>星月角距</dt><dd id="gap"></dd></div>
  </dl>
  <label>观测纬度 <output id="lat"></output><input id="latitude" type="range" min="-45" max="45" step=".25" value="0"></label>
  <p>在赤道跳到零时刻，再向北移动观测站，看全食如何变为偏食。经度固定为 0°。</p>
 </article>
</section>
<footer>
 <label>距中心对齐 <output id="clock"></output><input id="time" type="range" min="-43200" max="43200" step="1" value="-3600"></label>
 <nav><button id="back">倒放</button><button id="pause">暂停</button><button id="play">正放</button><button id="zero">零时刻</button>
 <select aria-label="播放速度"><option>60</option><option selected>300</option><option>1800</option></select> 倍</nav>
 <p>空格暂停或继续，J 反向，K 减速，L 加速。北向上，东向左。视野宽 1.6°。两条独立开普勒轨道，忽略大气、地形及临边昏暗。地平线按恒星中心判定。</p>
</footer>`
const get = (id:string) => document.getElementById(id)!
const slider = get('time') as HTMLInputElement
const latitude = get('latitude') as HTMLInputElement
const speed = document.querySelector('select')!
const ctx = document.querySelector('canvas')!.getContext('2d')!
function disk(x:number,y:number,r:number,fill:string|CanvasGradient) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(x,y,r,0,Math.PI*2)
  ctx.fill()
}
function render() {
  const t = slider.valueAsNumber
  const observe = surfaceObserver({periodS:86400,tiltDeg:23},t,[0,latitude.valueAsNumber],6.4e6)
  const [x,y,z] = planet.at(t).positionM
  const sun = observe([-x,-y,-z]), satellite = observe(moon.at(t).positionM)
  const event = stellarOccultation(sun,7e8,satellite,1.9e6)
  const {fraction,separationDeg:d,starRadiusDeg:r,moonRadiusDeg:s} = event
  const night = sun.altitudeDeg<=0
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
  const radius = 600*r
  const glow = ctx.createRadialGradient(480,480,radius,480,480,radius*2.6)
  glow.addColorStop(0,'#ffb75999');glow.addColorStop(1,'#ffb75900')
  disk(480,480,radius*2.6,glow)
  disk(480,480,radius,'#ffdd94')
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
