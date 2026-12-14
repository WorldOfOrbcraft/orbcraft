import * as THREE from 'three'
import {PlanetObject, applyCamera} from '../../src/three/PlanetObject'

import type {SurfaceLayer, ScalarLayer} from '../../src/core/scene'
import type {ElevationGrid} from '../../src/core/types'
import {median as statsMedian} from '../../src/perf/stats'

type Frame = {medianMs: number; png: string; textures: number}
declare global {interface Window {measureGlobe: typeof measureGlobe}}
const median = (values: number[]) => statsMedian(values) ?? 0

window.measureGlobe = measureGlobe
function measureGlobe() {
  const renderer = new THREE.WebGLRenderer({antialias:false, preserveDrawingBuffer:true})
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info')
  const device = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
  const software = /swiftshader|llvmpipe|software/i.test(device)
  const width = software ? 512 : 3840, height = width * .75, batch = software ? 1 : 32
  renderer.setSize(width, height)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, width/height, .001, 100)
  const planet = new PlanetObject({id:'p', name:'P', radiusM:6371000, coordinates:'body-fixed-east-north-degrees'})
  scene.add(planet)
  const grid: ElevationGrid = {width:512, height:256, bounds:[-180,-90,180,90],
    values:Float32Array.from({length:512*256}, (_,i) => Math.sin(i*.04)*3000)}
  const classes = {...grid, values:grid.values.map(v => +(v>0))}
  const photo = {...grid, rgba:Uint8Array.from({length:512*256*4}, (_,i) => i*59%256)}
  const scalar: ScalarLayer = {id:'a', kind:'scalar', palette:['#036','#fff','#f00'], domain:[-3000,3000],
    opacity:.5, grid, blend:{grid:classes,mix:.3}}
  const layers: SurfaceLayer[] = [scalar,
    {id:'b',kind:'classes',grid:classes,colors:{0:'#333',1:'#ad1'},opacity:.25},
    {id:'c',kind:'imagery',grid:photo,opacity:.2},
    {...scalar,id:'d',grid:{...grid,bounds:[-20,-35,40,60]}}]
  const pixel = new Uint8Array(4)
  // Synchronise once per batch. Wall time includes CPU submission and readback.
  function draw(i: number) {
    for (let j=0; j<batch; j++) {
      applyCamera(camera,{longitude:20+i+j*.01,latitude:30,zoom:2})
      renderer.render(scene,camera)
    }
    gl.readPixels(width/2,height/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
    if (!pixel[3]) throw Error('Empty globe centre')
  }
  const frames: Record<string, Frame> = {}
  try {
    for (const name of ['plain','terrain','mixed','layers']) {
      planet.setTerrain(name==='terrain'||name==='mixed' ? grid : undefined)
      planet.setSurfaceLayers(name==='mixed'||name==='layers' ? layers : [])
      for (let i=0;i<4;i++) draw(i)
      const times = []
      for (let i=0;i<13;i++) {
        const start = performance.now()
        draw(i)
        times.push((performance.now()-start)/batch)
      }
      frames[name] = {medianMs:median(times), png:renderer.domElement.toDataURL(), textures:renderer.info.memory.textures}
    }
    planet.setLod('quadtree')
    const pan = [], still = []
    for (let i=0;i<45;i++) {
      applyCamera(camera,{longitude:i*5,latitude:5,zoom:4})
      const start = performance.now()
      planet.updateLod(camera.position,1080)
      pan.push(performance.now()-start)
      const next = performance.now()
      for (let j=0;j<100;j++) planet.updateLod(camera.position,1080)
      still.push((performance.now()-next)/100)
    }
    return {device,width,height,batch,frames,lodCpuMs:{pan:median(pan),still:median(still)}}
  } finally {
    planet.dispose()
    renderer.dispose()
  }
}
