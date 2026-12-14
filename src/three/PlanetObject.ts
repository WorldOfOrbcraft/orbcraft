import * as THREE from 'three'
import earcut from 'earcut'
import {geoDistance, geoInterpolate} from 'd3-geo'
import type {Geometry, Position} from 'geojson'
import {RAD} from '../core/angles'
import type {Camera, LonLat, MapSelection, Planet, VectorFeature, VectorLayer} from '../core/types'
import type {SurfaceLayer} from '../core/scene'
import type {ElevationGrid} from '../terrain/grid'
import {sampleElevation} from '../terrain/grid'
import {cubeDirection, nodeId, selectCubeLod, type CubeNode} from '../terrain/lod'
import {createSurfaceMaterial} from './material'
import {resolveQuality, type QualityOptions, type QualitySettings} from '../core/quality'

export function unitPosition([lon, lat]: LonLat): THREE.Vector3 {const r = RAD; return new THREE.Vector3(Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r), Math.cos(lat * r) * Math.cos(lon * r))}
export function positionLonLat(position: THREE.Vector3): LonLat {const p = position.clone().normalize(); return [Math.atan2(p.x, p.z) * 180 / Math.PI, Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) * 180 / Math.PI]}
function disposeGroup(group: THREE.Group) {
  group.traverse(object => {
    if (object instanceof THREE.InstancedMesh) object.dispose()
    const mesh = object as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
    if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()
  })
  group.clear()
}
// All quadtree tiles have identical connectivity. Share the CPU index
// data, but give each geometry its own attribute for independent disposal.
const resolution = 16, stride = resolution + 1, surfaceVertices = stride * stride
function chunkLayout() {
  const indices = new Uint16Array(6 * (resolution * resolution + 4 * resolution))
  const edges = new Uint16Array(4 * stride)
  let at = 0
  for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) {
    const a = y * stride + x, b = a + 1, c = a + stride, d = c + 1
    indices.set([a,b,c,b,d,c], at)
    at += 6
  }
  for (let i = 0; i < stride; i++) {
    edges[i] = i
    edges[stride + i] = i * stride + resolution
    edges[2 * stride + i] = surfaceVertices - 1 - i
    edges[3 * stride + i] = (resolution - i) * stride
  }
  for (let i = 0; i < edges.length; i++) {
    if (i % stride === resolution) continue
    const a = edges[i], b = edges[i+1], c = surfaceVertices + i
    indices.set([a,c,b,b,c,c+1], at)
    at += 6
  }
  return {indices, edges}
}
let layout: ReturnType<typeof chunkLayout> | undefined
function chunkGeometry(node: CubeNode) {
  const {indices, edges} = layout ??= chunkLayout()
  const positions = new Float32Array((surfaceVertices + edges.length) * 3)
  const size = 2 ** -node.level
  let at = 0
  for (let y = 0; y <= resolution; y++) for (let x = 0; x <= resolution; x++) {
    const p = cubeDirection(node.face, (node.x + x / resolution) * size, (node.y + y / resolution) * size)
    positions[at++] = p[0]; positions[at++] = p[1]; positions[at++] = p[2]
    // Write skirts from the original doubles, including both copies of each corner.
    if (y === 0 || y === resolution || x === 0 || x === resolution) {
      const skirt = (i: number) => {
        const k = 3 * (surfaceVertices + i)
        positions[k] = p[0] * .997; positions[k+1] = p[1] * .997; positions[k+2] = p[2] * .997
      }
      if (y === 0) skirt(x)
      if (x === resolution) skirt(stride + y)
      if (y === resolution) skirt(2 * stride + resolution - x)
      if (x === 0) skirt(3 * stride + resolution - y)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  return geometry
}
export class PlanetObject extends THREE.Group {
  readonly surface = createSurfaceMaterial()
  readonly vectors = new THREE.Group()
  private sphere: THREE.Mesh
  private chunks = new Map<string, THREE.Mesh>()
  private lastLod?: number[]
  private terrain?: ElevationGrid
  private vectorLayers: readonly VectorLayer[] = []
  private lodMode: 'sphere' | 'quadtree' = 'sphere'
  private selected: MapSelection | null = null
  private pointBatch?: THREE.InstancedMesh
  private pointIndices = new Map<string, {index: number; color: string}>()
  private quality: QualitySettings = resolveQuality()
  readonly labels: {text: string; position: THREE.Vector3}[] = []
  private body: Planet
  get planet() {return this.body}
  set planet(next: Planet) {
    const uniforms = this.surface.material.uniforms
    this.updateFrame(next, this.terrain, this.vectorLayers, this.selected, uniforms.seaLevel.value, uniforms.exaggeration.value, !!uniforms.lighting.value)
  }
  constructor(planet: Planet) {
    super(); this.body = planet; this.name = planet.id
    this.surface.material.side = THREE.DoubleSide
    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), this.surface.material)
    this.add(this.sphere, this.vectors); this.surface.setTerrain(undefined, planet.radiusM)
  }
  setTerrain(grid?: ElevationGrid) {this.terrain = grid; this.surface.setTerrain(grid, this.planet.radiusM); this.setVectors(this.vectorLayers, this.selected)}
  setSurfaceLayers(layers: readonly SurfaceLayer[]) {this.surface.setLayers(layers)}
  setBaseColor(color: THREE.ColorRepresentation) {this.surface.material.uniforms.baseColor.value.set(color); return this}
  /** Unit direction toward the light in planet-local coordinates. */
  setLightDirection(direction: THREE.Vector3) {this.surface.material.uniforms.lightDirection.value.copy(direction).normalize(); return this}
  setQuality(options?: QualityOptions) {const next = resolveQuality(options); if (next.sphereSegments !== this.quality.sphereSegments) {this.sphere.geometry.dispose(); this.sphere.geometry = new THREE.SphereGeometry(1, next.sphereSegments, Math.ceil(next.sphereSegments / 2))}; this.quality = next}
  setStyle(seaLevelM: number, exaggeration: number, lighting = true) {
    this.updateFrame(this.body, this.terrain, this.vectorLayers, this.selected, seaLevelM, exaggeration, lighting)
  }
  updateFrame(planet: Planet, terrain: ElevationGrid | undefined, layers: readonly VectorLayer[], selection: MapSelection | null,
    seaLevelM: number, exaggeration: number, lighting: boolean) {
    const uniforms = this.surface.material.uniforms
    const rebuild = terrain !== this.terrain || layers !== this.vectorLayers ||
      uniforms.radiusM.value !== planet.radiusM || uniforms.exaggeration.value !== exaggeration
    this.body = planet
    if (terrain !== this.terrain) {
      this.surface.setTerrain(terrain, planet.radiusM)
      this.terrain = terrain
    }
    uniforms.radiusM.value = planet.radiusM
    uniforms.seaLevel.value = seaLevelM
    uniforms.exaggeration.value = exaggeration
    uniforms.lighting.value = +lighting
    if (rebuild) this.setVectors(layers, selection)
    else if (selection !== this.selected) this.setSelection(selection)
  }
  setLod(mode: 'sphere' | 'quadtree') {if (mode === this.lodMode) return; this.lodMode = mode; this.lastLod = undefined; this.sphere.visible = mode === 'sphere'; if (mode === 'sphere') for (const mesh of this.chunks.values()) mesh.visible = false}
  updateLod(cameraPosition: THREE.Vector3, viewportHeight: number) {
    if (this.lodMode !== 'quadtree') return
    const q = this.quality
    const view = [cameraPosition.x, cameraPosition.y, cameraPosition.z, viewportHeight,
      q.lodMaxLevel, q.lodMaxChunks, q.lodTargetPixels]
    if (this.lastLod && view.every((value,i) => value === this.lastLod![i])) return
    const nodes = selectCubeLod(cameraPosition.toArray(), viewportHeight, q.lodMaxLevel, q.lodMaxChunks, q.lodTargetPixels)
    for (const mesh of this.chunks.values()) mesh.visible = false
    for (const node of nodes) {
      const id = nodeId(node)
      let mesh = this.chunks.get(id)
      if (!mesh) {
        mesh = new THREE.Mesh(chunkGeometry(node), this.surface.material)
        this.add(mesh)
      } else this.chunks.delete(id)
      this.chunks.set(id, mesh)
      mesh.visible = true
    }
    this.lastLod = view
    // Keep recently visited chunks to avoid allocation/upload churn during backtracking.
    for (const [id, mesh] of this.chunks) {if (this.chunks.size <= q.lodMaxChunks * 2) break; if (!mesh.visible) {this.remove(mesh); mesh.geometry.dispose(); this.chunks.delete(id)}}
  }
  private surfacePoint(coordinates: Position): THREE.Vector3 {const lonLat = coordinates as LonLat, h = this.terrain ? sampleElevation(this.terrain, ...lonLat) : 0; return unitPosition(lonLat).multiplyScalar(1.002 + Math.max(-.19, (h ?? 0) / this.planet.radiusM * this.surface.material.uniforms.exaggeration.value))}
  setSelection(next: MapSelection | null) {
    const previous = this.selected
    if (previous?.layerId === next?.layerId && previous?.featureId === next?.featureId) {this.selected = next; return}
    const lookup = (selection: MapSelection) => this.pointIndices.get(JSON.stringify([selection.layerId, selection.featureId]))
    const oldPoint = previous && lookup(previous), newPoint = next && lookup(next)
    if (!this.pointBatch || (previous && !oldPoint) || (next && !newPoint)) {this.setVectors(this.vectorLayers, next); return}
    const colors = this.pointBatch.instanceColor!
    if (oldPoint) {this.pointBatch.setColorAt(oldPoint.index, new THREE.Color(oldPoint.color)); colors.addUpdateRange(oldPoint.index * 3, 3)}
    if (newPoint) {this.pointBatch.setColorAt(newPoint.index, new THREE.Color('#ffffff')); colors.addUpdateRange(newPoint.index * 3, 3)}
    colors.needsUpdate = true
    this.selected = next
  }
  setVectors(layers: readonly VectorLayer[], selected: MapSelection | null = null) {
    this.vectorLayers = layers; this.selected = selected; disposeGroup(this.vectors); this.labels.length = 0
    this.pointBatch = undefined; this.pointIndices.clear()
    const points = layers.filter(layer => layer.visible).flatMap(layer => layer.features.filter(feature => feature.geometry.type === 'Point').map(feature => ({layerId: layer.id, feature})))
    if (points.length) {
      const material = new THREE.ShaderMaterial({vertexShader: `varying vec3 markerColor; varying vec2 markerUV;
        void main(){markerColor=instanceColor;markerUV=uv*2.-1.;vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);center.xy+=position.xy*vec2(length(modelViewMatrix[0].xyz),length(modelViewMatrix[1].xyz));gl_Position=projectionMatrix*center;}`,
        fragmentShader: `varying vec3 markerColor; varying vec2 markerUV;void main(){if(dot(markerUV,markerUV)>1.)discard;gl_FragColor=vec4(markerColor,1.);
        #include <colorspace_fragment>
        }`})
      const instances = new THREE.InstancedMesh(new THREE.PlaneGeometry(.016, .016), material, points.length), matrix = new THREE.Matrix4()
      // Billboard picking uses the same circular radius, independent of camera orientation.
      instances.raycast = (raycaster, hits) => {const center = new THREE.Vector3(), world = new THREE.Matrix4(), sphere = new THREE.Sphere(), hit = new THREE.Vector3(); for (let i = 0; i < instances.count; i++) {instances.getMatrixAt(i, world); world.premultiply(instances.matrixWorld); center.setFromMatrixPosition(world); sphere.set(center, .008 * world.getMaxScaleOnAxis()); if (raycaster.ray.intersectSphere(sphere, hit)) {const distance = hit.distanceTo(raycaster.ray.origin); if (distance >= raycaster.near && distance <= raycaster.far) hits.push({distance, point: hit.clone(), object: instances, instanceId: i})}}}
      points.forEach(({layerId, feature}, index) => {
        this.pointIndices.set(JSON.stringify([layerId, feature.id]), {index, color: (feature.fill ?? '#ffe0a0').slice(0, 7)})
        const position = this.surfacePoint((feature.geometry as {coordinates: Position}).coordinates)
        instances.setMatrixAt(index, matrix.makeTranslation(position.x, position.y, position.z)); instances.setColorAt(index, new THREE.Color((selected?.layerId === layerId && selected.featureId === feature.id ? '#ffffff' : feature.fill ?? '#ffe0a0').slice(0, 7)))
        if (feature.label) this.labels.push({text: feature.label, position})
      })
      instances.userData.instances = points.map(({layerId, feature}) => ({layerId, featureId: feature.id})); this.vectors.add(instances)
      this.pointBatch = instances
    }
    for (const layer of layers) if (layer.visible) for (const feature of layer.features) if (feature.geometry.type !== 'Point') this.addFeature(layer.id, feature)
  }
  private addFeature(layerId: string, feature: VectorFeature) {
    const color = this.selected?.layerId === layerId && this.selected.featureId === feature.id ? '#ffe0a0' : feature.stroke ?? feature.fill ?? '#e2bb82'
    const data = {layerId, featureId: feature.id}
    const line = (points: Position[]) => {
      const positions: THREE.Vector3[] = []
      for (let i = 1; i < points.length; i++) {const a = points[i - 1] as LonLat, b = points[i] as LonLat, steps = Math.max(1, Math.ceil(geoDistance(a, b) / .025)), interpolate = geoInterpolate(a, b); for (let j = 0; j < steps; j++) positions.push(this.surfacePoint(interpolate(j / steps)))}
      positions.push(this.surfacePoint(points.at(-1)!))
      const object = new THREE.Line(new THREE.BufferGeometry().setFromPoints(positions), new THREE.LineBasicMaterial({color, transparent: true, opacity: feature.opacity ?? 1})); object.userData = data; this.vectors.add(object)
    }
    const polygon = (rings: Position[][]) => {
      if (!rings.length) return
      if (feature.stroke) for (const ring of rings) line(ring)
      if (!feature.fill) return
      const coordinates: number[] = [], holes: number[] = []; let count = 0
      const anchor = rings[0][0][0]
      for (let i = 0; i < rings.length; i++) {if (i) holes.push(count); for (const p of rings[i].slice(0, -1)) {coordinates.push(anchor + THREE.MathUtils.euclideanModulo(p[0] - anchor + 180, 360) - 180, p[1]); count++}}
      const triangles = earcut(coordinates, holes), vertices: number[] = []
      const append = (a: LonLat, b: LonLat, c: LonLat, level: number) => {
        if (!level) {for (const p of [a, b, c]) vertices.push(...this.surfacePoint(p).toArray()); return}
        const ab = geoInterpolate(a, b)(.5), bc = geoInterpolate(b, c)(.5), ca = geoInterpolate(c, a)(.5)
        append(a, ab, ca, level - 1); append(ab, b, bc, level - 1); append(ca, bc, c, level - 1); append(ab, bc, ca, level - 1)
      }
      for (let i = 0; i < triangles.length; i += 3) {const p = triangles.slice(i, i + 3).map(index => [coordinates[index * 2], coordinates[index * 2 + 1]] as LonLat); append(p[0], p[1], p[2], 2)}
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
      const alpha = feature.fill.length === 9 ? parseInt(feature.fill.slice(7), 16) / 255 : 1
      const object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({color: feature.fill.slice(0, 7), side: THREE.DoubleSide, transparent: true, opacity: (feature.opacity ?? 1) * alpha, depthWrite: false})); object.userData = data; this.vectors.add(object)
    }
    const visit = (geometry: Geometry) => {
      switch (geometry.type) {
        case 'Point': {
          const object = new THREE.Mesh(new THREE.SphereGeometry(.008, 8, 6), new THREE.MeshBasicMaterial({color: feature.fill ?? color})); object.position.copy(this.surfacePoint(geometry.coordinates)); object.userData = data; this.vectors.add(object)
          if (feature.label) this.labels.push({text: feature.label, position: object.position.clone()}); break
        }
        case 'MultiPoint': for (const coordinates of geometry.coordinates) visit({type: 'Point', coordinates}); break
        case 'LineString': line(geometry.coordinates); break
        case 'MultiLineString': for (const points of geometry.coordinates) line(points); break
        case 'Polygon': polygon(geometry.coordinates); break
        case 'MultiPolygon': for (const rings of geometry.coordinates) polygon(rings); break
        case 'GeometryCollection': for (const child of geometry.geometries) visit(child)
      }
    }
    visit(feature.geometry)
  }
  dispose() {disposeGroup(this.vectors); this.pointBatch = undefined; this.pointIndices.clear(); this.labels.length = 0; this.vectorLayers = []; this.terrain = undefined; this.sphere.geometry.dispose(); for (const mesh of this.chunks.values()) mesh.geometry.dispose(); this.chunks.clear(); this.surface.dispose(); this.clear()}
}
export function applyCamera(camera: THREE.PerspectiveCamera, view: Camera) {camera.position.copy(unitPosition([view.longitude, view.latitude])).multiplyScalar(1 + 4 / 2 ** (view.zoom - 1)); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()}
