import {mountCesium, mountMapLibre, mountOpenGlobus, mountITowns, mountProcedural, mountThreeGlobe, type ExternalBackend} from '../src/integrations'
import {worldPacks} from '../src/worlds'
import type {QualityPreset} from '../src'
import 'maplibre-gl/dist/maplibre-gl.css'
import 'cesium/Build/Cesium/Widgets/widgets.css'
const host = document.getElementById('engine-host')!, select = document.getElementById('engine') as HTMLSelectElement, status = document.getElementById('status')!
const project = worldPacks[0].create(); project.planet.radiusM = 6378137
let controller: ExternalBackend | null = null, revision = 0, shown = false
async function mount() {
  const id = ++revision; controller?.dispose(); controller = null
  const surface = document.createElement('div'); surface.style.cssText = 'position:relative;width:100%;height:100%'; host.replaceChildren(surface); status.textContent = '加载中'; host.dataset.ready = 'false'
  try {
    const name = select.value, quality = {preset: (document.getElementById('quality') as HTMLSelectElement).value as QualityPreset}
    const next = name === 'cesium' ? await mountCesium(surface, project.planet, project.camera, quality, `${import.meta.env.BASE_URL}cesium/`) : name === 'openglobus' ? await mountOpenGlobus(surface, project.planet, project.camera, quality) : name.startsWith('itowns') ? await mountITowns(surface, project.camera, name.endsWith('planar'), quality) : name === 'three-globe' ? await mountThreeGlobe(surface, project.camera, quality) : name === 'procedural' ? await mountProcedural(surface, project.planet, project.camera, 42, quality) : await mountMapLibre(surface, project.camera, quality)
    if (id !== revision) {next.dispose(); return}
    controller = next; status.textContent = `${name} 已挂载`; host.dataset.ready = 'true'; host.dataset.backend = name
  } catch (error) {if (id === revision) {status.textContent = String(error); host.dataset.error = String(error)}}
}
select.onchange = () => {delete host.dataset.error; void mount()}
document.getElementById('quality')!.onchange = () => {delete host.dataset.error; void mount()}
document.getElementById('camera')!.onclick = () => {try {controller!.setCamera({...project.camera, longitude: 20, latitude: 15}); status.textContent = '相机已更新'} catch (error) {status.textContent = String(error)}}
document.getElementById('vectors')!.onclick = () => {try {shown = !shown; controller!.setVectors(shown ? project.layers : []); status.textContent = '图层已更新'} catch (error) {status.textContent = String(error)}}
window.addEventListener('pagehide', () => {++revision; controller?.dispose()})
const requested = new URLSearchParams(location.search).get('engine'); if (requested) select.value = requested
void mount()
