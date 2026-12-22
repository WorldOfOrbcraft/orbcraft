import type {SystemScene} from './systemTypes'

/** Portable viewer for the normalized system scene. */
export function systemHtml(scene: SystemScene): string {
  const payload = Buffer.from(JSON.stringify(scene), 'utf8').toString('base64')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Orbcraft System Viewer</title>
<style>
:root { color-scheme: dark; font: 16px system-ui, sans-serif; background: #090d16; color: #edf3ff; }
* { box-sizing: border-box; }
body { margin: 0; background: radial-gradient(ellipse at top, #162539, transparent 65vh); }
main { width: min(100%, 76rem); margin: auto; padding: clamp(.75rem, 3vw, 2rem); }
header { margin-bottom: .9rem; }
h1 { font-size: clamp(1.4rem, 4vw, 2.25rem); letter-spacing: -.035em; margin: 0; }
p { color: #aebcd0; margin: .35rem 0 0; }
.viewer { overflow: hidden; border: 1px solid #344359; border-radius: 1rem; background: #121c2b; }
.stage { position: relative; width: 100%; min-height: 16rem; max-height: 70vh; background: #060c19; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
canvas:active { cursor: grabbing; }
.hint { position: absolute; bottom: .75rem; left: .75rem; right: .75rem; width: fit-content; margin: 0; padding: .25rem .5rem; color: #d8e4f7; background: #090d16dc; border-radius: .35rem; font-size: .75rem; pointer-events: none; }
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; padding: .75rem; }
.timeline { display: flex; align-items: center; gap: .65rem; flex: 1 1 17rem; min-width: 0; }
input[type=range] { flex: 1; min-width: 2rem; accent-color: #7de5df; }
output { font-size: .8rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
button { background: #1d2c40; border: 1px solid #475c76; border-radius: .45rem; color: inherit; font: inherit; min-height: 2.5rem; padding: .3rem .7rem; cursor: pointer; }
button:hover { background: #314663; }
#play { min-width: 5rem; color: #bafffa; }
:focus-visible { outline: 2px solid #7de5df; outline-offset: 2px; }
canvas:focus-visible { outline-offset: -3px; }
ul { list-style: none; margin: 0; padding: .65rem .75rem; border-top: 1px solid #344359; display: flex; flex-wrap: wrap; gap: .45rem 1rem; }
li { display: flex; align-items: baseline; gap: .4rem; min-width: 0; overflow-wrap: anywhere; font-size: .85rem; }
li[hidden] { display: none; }
li span { display: inline-block; flex: 0 0 .65rem; height: .65rem; border-radius: 50%; border: 1px solid #ffffff40; }
</style>
</head>
<body>
<main>
<header><h1>Orbcraft System Viewer</h1><p>Orthographic view · Linear interpolation · Illustrative lighting</p></header>
<section class="viewer" aria-label="System viewer">
  <div class="stage">
    <canvas tabindex="0" aria-label="System view" aria-describedby="hint"></canvas>
    <p class="hint" id="hint">Drag or use arrow keys to rotate. Scroll or use the zoom buttons.</p>
  </div>
  <div class="controls">
    <button id="play" type="button">Play</button>
    <div class="timeline">
      <input id="time" type="range" aria-label="Scene time" min="0" step="any" value="0">
      <output for="time" id="clock"></output>
    </div>
    <button id="out" type="button" aria-label="Zoom out">−</button>
    <button id="in" type="button" aria-label="Zoom in">+</button>
    <button id="home" type="button" title="Reset camera and time">Home</button>
    <label><input id="labels" type="checkbox" checked> Labels</label>
  </div>
  <ul id="bodies" aria-label="Bodies"></ul>
</section>
<noscript><p>Enable JavaScript to use the system viewer.</p></noscript>
</main>
<script id="scene" type="application/octet-stream">${payload}</script>
<script>
'use strict';
const byId = id => document.getElementById(id);
const bytes = Uint8Array.from(atob(byId('scene').textContent), c => c.charCodeAt(0));
const scene = JSON.parse(new TextDecoder().decode(bytes));
const stage = document.querySelector('.stage');
const canvas = stage.querySelector('canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const time = byId('time');
const clock = byId('clock');
const play = byId('play');
const labels = byId('labels');
const aspect = scene.width / scene.height;
stage.style.aspectRatio = String(aspect);
time.max = scene.duration;

function rgb(hex) {
  const n = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0;
  return [n >> 16, n >> 8 & 255, n & 255, 255];
}
const bodies = scene.bodies.map(body => {
  const color = rgb(body.color);
  const entry = document.createElement('li');
  const swatch = document.createElement('span');
  swatch.setAttribute('aria-hidden', 'true');
  swatch.style.backgroundColor = 'rgb(' + color.slice(0, 3).join(',') + ')';
  entry.append(swatch, document.createTextNode(body.name));
  byId('bodies').append(entry);
  return { ...body, color, entry };
});
const clear = new Uint32Array(Uint8Array.from(rgb(scene.background)).buffer)[0];
const light = 1 / Math.sqrt(3);
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
let yaw = 0, pitch = 0, zoom = 1, t = 0;
let frame, packed, depth, request = null, started = null;
let playing = false, pointer = null;

function render() {
  const { width, height } = canvas;
  const scale = Math.min(height, width / aspect) * zoom / scene.span;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const projected = [];
  packed.fill(clear);
  depth.fill(-Infinity);
  for (const body of bodies) {
    const active = t >= (body.startS ?? 0) && (body.endS === undefined || t < body.endS);
    body.entry.hidden = !active;
    if (!active) continue;
    let x = body.x + body.vx * t, y = body.y + body.vy * t, z = body.z + body.vz * t;
    if (body.track) {
      let lo=0, hi=body.track.length-1;
      while (hi-lo>1) {
        const mid=(lo+hi)>>>1;
        if (body.track[mid][0]<=t) lo=mid; else hi=mid;
      }
      const a=body.track[lo], b=body.track[hi], f=(t-a[0])/(b[0]-a[0]);
      [x,y,z]=t>=b[0]?b.slice(1):[1,2,3].map(i=>a[i]+f*(b[i]-a[i]));
    }
    const turnedZ = -sy * x + cy * z;
    const centerX = (width - 1) / 2 + (cy * x + sy * z) * scale;
    const centerY = (height - 1) / 2 - (cp * y - sp * turnedZ) * scale;
    const centerZ = sp * y + cp * turnedZ;
    const radius = body.radius * scale;
    if (centerX + radius < 0 || centerX - radius > width - 1) continue;
    const top = Math.max(0, Math.ceil(centerY - radius));
    const bottom = Math.min(height - 1, Math.floor(centerY + radius));
    if (top > bottom) continue;
    const [red, green, blue] = body.color;
    for (let row = top; row <= bottom; row++) {
      const ny = (centerY - row) / radius;
      const rowSquared = Math.max(0, 1 - ny * ny);
      const rowRadius = radius * Math.sqrt(rowSquared);
      const left = Math.max(0, Math.ceil(centerX - rowRadius));
      const right = Math.min(width - 1, Math.floor(centerX + rowRadius));
      for (let col = left, pixel = row * width + left; col <= right; col++, pixel++) {
        const nx = (col - centerX) / radius;
        const nz = Math.sqrt(Math.max(0, rowSquared - nx * nx));
        const surface = centerZ + body.radius * nz;
        if (surface <= depth[pixel]) continue;
        depth[pixel] = surface;
        const lit = 0.22 + 0.78 * Math.max(0, (-nx + ny + nz) * light);
        frame.data[pixel * 4] = Math.round(red * lit);
        frame.data[pixel * 4 + 1] = Math.round(green * lit);
        frame.data[pixel * 4 + 2] = Math.round(blue * lit);
      }
    }
    projected.push({ name: body.name, x: centerX, y: centerY, z: centerZ, radius, bodyRadius: body.radius });
  }
  ctx.putImageData(frame, 0, 0);
  if (!labels.checked) return;
  const fontSize = 13 * width / canvas.clientWidth;
  ctx.font = fontSize + 'px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = '#080b12';
  ctx.lineWidth = fontSize / 4;
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#f1f6ff';
  for (const body of projected) {
    const col = Math.round(body.x), row = Math.round(body.y);
    const epsilon = Math.max(1, Math.abs(body.z), body.bodyRadius) * Number.EPSILON * 8;
    if (col < 0 || col >= width || row < 0 || row >= height ||
        depth[row * width + col] > body.z + body.bodyRadius + epsilon) continue;
    const x = body.x + .5, y = body.y + body.radius + fontSize / 3;
    ctx.strokeText(body.name, x, y, width * .8);
    ctx.fillText(body.name, x, y, width * .8);
  }
}

function schedule() {
  if (request === null) request = requestAnimationFrame(update);
}
function update(now) {
  request = null;
  if (playing) {
    started ??= now - t * 1000;
    t = Math.min(scene.duration, (now - started) / 1000);
    if (t === scene.duration) setPlaying(false);
  }
  time.value = t;
  clock.textContent = t.toFixed(2) + ' / ' + scene.duration.toFixed(2) + ' s';
  render();
  if (playing) schedule();
}
function setPlaying(value) {
  playing = value;
  started = null;
  play.textContent = playing ? 'Pause' : 'Play';
}
function resize() {
  const cssWidth = canvas.clientWidth, cssHeight = canvas.clientHeight;
  if (!cssWidth || !cssHeight) return;
  // Bound the software renderer's buffers on high-DPI displays.
  const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(550000 / (cssWidth * cssHeight)));
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (!frame || width !== canvas.width || height !== canvas.height) {
    canvas.width = width;
    canvas.height = height;
    frame = ctx.createImageData(width, height);
    packed = new Uint32Array(frame.data.buffer);
    depth = new Float64Array(width * height);
  }
  schedule();
}
new ResizeObserver(resize).observe(stage);
resize();

play.addEventListener('click', () => {
  if (!playing && t === scene.duration) t = 0;
  setPlaying(!playing);
  schedule();
});
time.addEventListener('input', () => {
  setPlaying(false);
  t = time.valueAsNumber;
  schedule();
});
byId('home').addEventListener('click', () => {
  yaw = pitch = t = 0;
  zoom = 1;
  setPlaying(false);
  schedule();
});
labels.addEventListener('change', schedule);
function adjustZoom(delta) {
  zoom = clamp(zoom * Math.exp(delta), .15, 12);
  schedule();
}
byId('out').addEventListener('click', () => adjustZoom(-.2));
byId('in').addEventListener('click', () => adjustZoom(.2));
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
  adjustZoom(-clamp(event.deltaY * unit * .002, -.5, .5));
}, { passive: false });
function rotate(dx, dy) {
  yaw = (yaw + dx * .01) % (2 * Math.PI);
  pitch = clamp(pitch + dy * .01, -Math.PI / 2, Math.PI / 2);
  schedule();
}
const arrows = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
canvas.addEventListener('keydown', event => {
  if (!Object.hasOwn(arrows, event.key)) return;
  event.preventDefault();
  rotate(...arrows[event.key]);
});
canvas.addEventListener('pointerdown', event => {
  if (pointer || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  rotate(event.clientX - pointer.x, event.clientY - pointer.y);
  pointer.x = event.clientX;
  pointer.y = event.clientY;
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer?.id === event.pointerId) pointer = null;
});
</script>
</body>
</html>
`
}
