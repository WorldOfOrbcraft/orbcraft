import type {EclipseField} from '../gpu/eclipse'
import type {PointLightField} from '../gpu/pointLights'
export {createEclipseField, eclipseVisibility, type EclipseField, type EclipseBody, type DistantSun} from '../gpu/eclipse'
export {createPointLights, addPointFlux, addPointIrradiance, POINT_LIGHT_CAPACITY, type PointLightField, type PointLightOptions, type PointLightSource} from '../gpu/pointLights'
export {SHOULDER_TONE_MAPPING, setMaterialToneMapping, shoulderToneMap, shoulderToneMappingGLSL, useShoulderToneMapping, type MaterialToneMapping, type ShoulderToneMapping} from './toneMapping'
import {setMaterialToneMapping, type MaterialToneMapping} from './toneMapping'
import * as THREE from 'three'
import {triangulate} from '../geometry/polygonMesh'
import {geoDistance, geoInterpolate} from 'd3-geo'
import type {Geometry, Position} from '../core/geojson'
import {RAD} from '../core/angles'
import type {Camera, LonLat, MapSelection, Planet, VectorFeature, VectorLayer} from '../core/types'
import type {SurfaceLayer} from '../core/scene'
import type {ElevationGrid} from '../core/elevationGrid'
import {sampleElevation} from '../core/elevationGrid'
import {cubeDirection, nodeId, selectCubeLod, type CubeNode} from '../terrain/lod'
import {createSurfaceMaterial} from './material'
import {createScatteringShell} from './atmosphere'
import {EARTH_ATMOSPHERE, type AtmosphereScattering} from '../gpu/atmosphereScattering'
import type {DiscWaterMask} from '../gpu/discs/waterMask'
import type {OceanSurface} from '../gpu/realism/ocean'
import type {NightEmission} from '../gpu/realism/night'
import type {CloudLayer} from '../gpu/realism/clouds'
export type {CloudLayer, NightEmission, OceanSurface}
export {EARTH_ATMOSPHERE, EARTH_ATMOSPHERE_FULL, atmosphereTable, atmosphereTableAsync, atmosphereTableReady, atmosphereTableTiming, type AtmosphereScattering} from '../gpu/atmosphereScattering'
export {coxMunkAlpha, GLINT_WIND_MS} from '../gpu/glint'
import type {SurfaceImageSource} from './surfaceImage'
import {resolveQuality, type QualityOptions, type QualitySettings} from '../core/quality'
import type {SurfacePointOptions} from './surfaceProjection'
import {tidalFrame, type TidalFigure} from './tide'
export {equilibriumElongation, prolateTide, tidalFrame, type TidalFigure} from './tide'
export {createSurfaceProjector, projectSurfacePoint} from './surfaceProjection'
export type {SurfaceOcclusion, SurfacePointOptions, SurfaceProjector, SurfaceProjectorOptions, SurfaceScreenPoint, SurfaceViewport} from './surfaceProjection'
export type {SurfaceTerrainStyle} from './material'
export type {SurfaceImageSource} from './surfaceImage'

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
// Lowest and highest valid value of a grid, once per grid object.
const elevationRanges = new WeakMap<ElevationGrid, readonly [number, number]>()
function elevationRange(grid: ElevationGrid): readonly [number, number] {
  let range = elevationRanges.get(grid)
  if (!range) {
    let min = Infinity, max = -Infinity
    for (let i = 0; i < grid.values.length; i++) {const v = grid.values[i]; if (Number.isFinite(v) && v !== grid.noData) {if (v < min) min = v; if (v > max) max = v}}
    range = min <= max ? [min, max] : [0, 0]
    elevationRanges.set(grid, range)
  }
  return range
}
// A planar triangle whose corners lie at radius >= r, within an angle θ of a
// common centre, stays at radius >= r cos θ; θ is at most the longest edge / √3.
const sagOf = (edge: number) => Math.cos(edge * 1.01 / Math.sqrt(3))
let chunkEdge: number | undefined
function quadtreeEdge() {
  if (chunkEdge !== undefined) return chunkEdge
  // Cells of a level-0 face are the largest any level draws; every face is the same up to rotation.
  let edge = 0
  const at = (x: number, y: number) => cubeDirection(4, x / resolution, y / resolution)
  const angle = (a: number[], b: number[]) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x, y + 1), d = at(x + 1, y + 1)
    edge = Math.max(edge, angle(a, b), angle(a, c), angle(b, c), angle(b, d), angle(c, d))
  }
  return chunkEdge = edge
}
const meshScratch = /* @__PURE__ */ Array.from({length: 8}, () => new THREE.Vector3())
const figureScratch = /* @__PURE__ */ Array.from({length: 3}, () => new THREE.Vector3())
// 0.47.0: `extends THREE.Group` left a read of the namespace's member (`e.Group`) in every bundle that imports anything
// of this module, because a bundler keeps a member read it cannot prove free of getters. The read now sits in a call
// marked pure, which a bundler drops when `PlanetObject` is unused. A named `import {Group}` would do the same, but Vite
// replaces an optional peer that is not installed with a stub that has no named exports, and the build then fails.
function groupClass(three: typeof THREE) {return three.Group}
const PlanetBase = /* @__PURE__ */ groupClass(THREE)

export class PlanetObject extends PlanetBase {
  readonly surface = createSurfaceMaterial()
  readonly vectors = new THREE.Group()
  private sphere: THREE.Mesh
  private chunks = new Map<string, THREE.Mesh>()
  private lastLod?: number[]
  private terrain?: ElevationGrid
  private minAxis = 1
  // Rows of the rotation from body-fixed axes to the reference figure's axes; undefined for none (0.29 tides).
  private figure?: readonly (readonly [number, number, number])[]
  private vectorLayers: readonly VectorLayer[] = []
  private lodMode: 'sphere' | 'quadtree' = 'sphere'
  private selected: MapSelection | null = null
  private pointBatch?: THREE.InstancedMesh
  private pointIndices = new Map<string, {index: number; color: string}>()
  private quality: QualitySettings = resolveQuality()
  private air: AtmosphereScattering | null = null
  private airShell?: THREE.Mesh
  private airReady: Promise<void> = Promise.resolve()
  private tone: MaterialToneMapping | false | null = null
  private clouds: CloudLayer | null = null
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
  /**
   * Radial reference ellipsoid. Supply body-fixed axes (0° E, 90° E, north)
   * divided by planet.radiusM, the longest semiaxis. Pass null for a sphere.
   * Input latitude remains planetocentric. Use only heights relative to this
   * reference figure, never heights that already include its flattening.
   */
  setReferenceAxes(axes: readonly [number, number, number] | null) {
    return this.setFigure(axes, undefined)
  }
  private setFigure(axes: readonly [number, number, number] | null, rows: readonly (readonly [number, number, number])[] | undefined) {
    const [a,b,c] = axes ?? [1,1,1]
    if (!(a > .2 && b > .2 && c > .2 && Math.max(a,b,c) === 1))
      throw new RangeError('Reference semiaxis ratios must exceed 0.2 and have maximum 1')
    const q: THREE.Vector3 = this.surface.material.uniforms.inverseAxesSq.value
    const m: THREE.Matrix3 = this.surface.material.uniforms.ocFigure.value
    const same = (u?: readonly (readonly number[])[], v?: readonly (readonly number[])[]) => u === v || !!u && !!v && u.every((row, i) => row.every((x, j) => x === v[i][j]))
    if (q.x === 1/(b*b) && q.y === 1/(c*c) && q.z === 1/(a*a) && same(rows, this.figure)) return this
    q.set(1/(b*b), 1/(c*c), 1/(a*a))
    if (rows) m.set(rows[0][0], rows[0][1], rows[0][2], rows[1][0], rows[1][1], rows[1][2], rows[2][0], rows[2][1], rows[2][2])
    else m.identity()
    this.figure = rows
    this.minAxis = Math.min(a,b,c)
    this.vertexRadii = undefined
    this.setVectors(this.vectorLayers, this.selected)
    return this
  }
  /**
   * Tidally elongated reference figure (docs/render-0290.md §6): the long axis along `tide.axis` (body-fixed local
   * axes), the linear equilibrium prolate shape for `elongation` = (a − c)/R or explicit `ratios` (e.g. a Roche
   * ellipsoid). Shading, terrain, the limb, the air, picking (`intersectReference`) and surface positions follow it;
   * keep `planet.radiusM` the long semiaxis (`prolateTide(e).longOverMean` × mean radius). Latitude and longitude stay
   * planetocentric directions. Null restores the sphere (and replaces any `setReferenceAxes` figure). The ring
   * shadow on a tidal figure uses its axes without the rotation.
   */
  setTide(tide: TidalFigure | null): this {
    if (!tide) return this.setFigure(null, undefined)
    const {rows, axes} = tidalFrame(tide)
    return this.setFigure(axes, rows)
  }
  // Body-fixed vector in the figure's axes.
  private toFigure(x: number, y: number, z: number, out: THREE.Vector3) {
    const r = this.figure
    return r ? out.set(r[0][0]*x + r[0][1]*y + r[0][2]*z, r[1][0]*x + r[1][1]*y + r[1][2]*z, r[2][0]*x + r[2][1]*y + r[2][2]*z) : out.set(x, y, z)
  }
  /** Intersect a planet-local ray with the reference figure, before terrain displacement. */
  intersectReference(ray: THREE.Ray, target = new THREE.Vector3()): THREE.Vector3 | null {
    const q: THREE.Vector3 = this.surface.material.uniforms.inverseAxesSq.value
    const o = this.toFigure(ray.origin.x, ray.origin.y, ray.origin.z, figureScratch[0]), d = this.toFigure(ray.direction.x, ray.direction.y, ray.direction.z, figureScratch[1])
    const a = d.x*d.x*q.x + d.y*d.y*q.y + d.z*d.z*q.z
    const b = d.x*o.x*q.x + d.y*o.y*q.y + d.z*o.z*q.z
    // Minimise distance in scaled coordinates. Avoid subtracting squared
    // camera distances to decide whether a distant ray grazes the limb.
    if (!(a > 0)) return null
    const k = -b/a, x = o.x + k*d.x, y = o.y + k*d.y, z = o.z + k*d.z
    const h = (1 - (x*x*q.x + y*y*q.y + z*z*q.z))/a
    if (!(h >= 0)) return null
    const root = Math.sqrt(h)
    if (k + root < 0) return null
    return ray.at(k >= root ? k-root : k+root, target)
  }
  private referenceRadius(x: number, y: number, z: number, length: number) {
    if (this.minAxis === 1) return 1
    const q: THREE.Vector3 = this.surface.material.uniforms.inverseAxesSq.value
    const f = this.toFigure(x, y, z, figureScratch[2])
    return length / Math.sqrt(f.x*f.x*q.x + f.y*f.y*q.y + f.z*f.z*q.z)
  }
  setTerrain(grid?: ElevationGrid) {this.terrain = grid; this.surface.setTerrain(grid, this.planet.radiusM); this.setVectors(this.vectorLayers, this.selected)}
  setSurfaceLayers(layers: readonly SurfaceLayer[]) {this.surface.setLayers(layers)}
  /**
   * Whole-globe measured image, already decoded (docs/surface-image.md): equirectangular 2:1, pixel centres from
   * −180° (west) to +180° (east), first row north. Uploaded once as an sRGB texture and drawn over the base colour
   * and terrain palette, under surface layers, with the same terrain displacement and lighting; null clears it.
   * The previous texture is disposed; the source is kept (not copied) until cleared, replaced or disposed.
   */
  setSurfaceImage(image: SurfaceImageSource | null): this {this.surface.setImage(image); return this}
  /** The measured image the surface is drawn with, or null. */
  get surfaceImage(): SurfaceImageSource | null {return this.surface.image}
  /** Set or clear a separate, display-only cloud composite on a thin shell. */
  setCloudImage(image: SurfaceImageSource | null): this {this.surface.setCloudImage(image); return this}
  get cloudImage(): SurfaceImageSource | null {return this.surface.cloudImage}
  /**
   * Physically based single-scattering atmosphere in solar photometry (docs/render-realism-0280.md): a lit limb and
   * twilight beside the globe, aerial perspective over the ground and sunlight reddened toward the terminator.
   * Parameters are SI and scale with `planet.radiusM`; the default is Earth's clear sky (Bruneton & Neyret 2008).
   * Pass null to remove it. No effect in map photometry. Adds one child mesh, which `dispose` releases.
   *
   * `background` (0.30, docs/render-0300.md §5): build a missing ozone or multiple-scattering table in a worker
   * instead of on this thread; the air draws its single-scattering form until then. `atmosphereReady` resolves when
   * the table is in use, the moment to redraw a still view.
   */
  setAtmosphere(air: AtmosphereScattering | null = EARTH_ATMOSPHERE, options: {background?: boolean} = {}): this {
    this.airReady = this.surface.setAtmosphere(air, this.body.radiusM, !!options.background)
    this.air = air
    if (!air) {
      if (this.airShell) {this.remove(this.airShell); this.airShell.geometry.dispose(); (this.airShell.material as THREE.Material).dispose(); this.airShell = undefined}
      return this
    }
    if (!this.airShell) {
      this.airShell = createScatteringShell(this.surface.material.uniforms)
      if (this.tone !== null) setMaterialToneMapping(this.airShell.material as THREE.ShaderMaterial, this.tone)
    }
    this.airShell.scale.setScalar(1 + air.topM / this.body.radiusM)
    if (!this.airShell.parent) this.add(this.airShell)
    return this
  }
  /** The current atmosphere parameters, or null. */
  get atmosphere(): AtmosphereScattering | null {return this.air}
  /** Resolves when the last `setAtmosphere` draws in full (at once unless its table is building in the background). */
  get atmosphereReady(): Promise<void> {return this.airReady}
  /**
   * Tone mapping of this globe's surface and air shell alone (0.30, docs/render-0300.md §4): the shoulder curve with
   * these parameters, `false` for none (exact linear colours), or null (default) to follow the renderer. Other objects
   * keep the renderer's operator. See `setMaterialToneMapping`.
   */
  setToneMapping(options: MaterialToneMapping | false | null): this {
    this.tone = options
    setMaterialToneMapping(this.surface.material, options)
    if (this.airShell) setMaterialToneMapping(this.airShell.material as THREE.ShaderMaterial, options)
    return this
  }
  /**
   * Open-water coverage for the sun glint in solar photometry, registered like the surface image (see
   * `DiscWaterMask`), or null. Without a mask no pixel glints. `windMs` sets the Cox–Munk glint width (default 7).
   */
  setWaterMask(mask: DiscWaterMask | null, windMs?: number): this {
    this.surface.setWaterMask(mask)
    if (windMs !== undefined) this.surface.setGlintWind(windMs)
    return this
  }
  setBaseColor(color: THREE.ColorRepresentation) {this.surface.material.uniforms.baseColor.value.set(color); return this}
  /** Shadow on the solar-lit surface. Supply body-local axes and the same
   * radius as this planet. No effect in map mode. Clear with undefined. */
  setEclipse(field?: EclipseField) {
    const u = this.surface.material.uniforms
    u.ocCasterCount.value=field?.count??0
    if (field) {
      u.ocSun.value.set(field.sun)
      u.ocCasters.value.set(field.casters)
      u.ocParallax.value=field.parallax
    }
    // 0.49: a field made with limb darkening or caster air compiles the refined light; a plain one keeps the 0.48 shadow.
    this.surface.setEclipseLight(field)
    return this
  }
  /**
   * Sea optics over the water mask (0.49, docs/guides/realism.md): Cox–Munk glint with exact Fresnel and Smith
   * shadowing, whitecaps, and with `setAtmosphere` the sky reflected by the sea. Null restores the 0.48 glint.
   */
  setOcean(ocean: OceanSurface | null): this {this.surface.setOcean(ocean); return this}
  /** City lights or thermal glow from a mask on the night side in solar photometry (0.49), or null. */
  setNightEmission(emission: NightEmission | null): this {this.surface.setNightEmission(emission); return this}
  /**
   * A two-stream cloud deck over the cloud image (0.49): cloud tops lit at their height, ground light transmitted, and
   * shadows displaced by the deck height. Null restores the illustrative film. Heights scale with this planet's radius.
   */
  setCloudLayer(clouds: CloudLayer | null): this {this.clouds = clouds; this.surface.setCloudLayer(clouds, this.body.radiusM); return this}
  /**
   * Incandescent sources lighting this globe in solar photometry, e.g. an impact fireball (docs/render-0290.md §4):
   * prepare them with `createPointLights` in this planet's local axes and radius. They add to the sun, their own
   * horizon and the same casters as `setEclipse` shadow them. Clear with undefined; none by default.
   */
  setPointLights(field?: PointLightField) {this.surface.setPointLights(field); return this}
  /** Select the lit response. Map lighting is the default. Solar uses a
   * body-fixed direction, smooth sphere normals and linear Lambert shading.
   * setStyle(..., false) bypasses both responses for original-image inspection. */
  setPhotometry(mode: 'map' | 'solar') {
    if (mode !== 'map' && mode !== 'solar') throw new RangeError('Unknown photometry')
    this.surface.material.uniforms.solarLight.value = +(mode === 'solar')
    return this
  }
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
    const radiusChanged = planet.radiusM !== this.body.radiusM
    this.body = planet
    if (radiusChanged && this.air) this.setAtmosphere(this.air)
    if (radiusChanged && this.clouds) this.surface.setCloudLayer(this.clouds, planet.radiusM)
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
  /**
   * Planet-local position (radius 1 = `planet.radiusM`) of a surface point where the GPU surface draws it:
   * elevation from `point.elevationM`, else the bilinear sample of the current terrain (0 where it has no
   * value, as the shader), scaled by the current exaggeration and clamped at -0.2 radius as the vertex shader
   * does; `liftM` is added unexaggerated. Without terrain or with exaggeration 0 the mesh is the sphere.
   */
  surfacePosition([lon, lat]: LonLat, point: SurfacePointOptions = {}, target = new THREE.Vector3()): THREE.Vector3 {
    const exaggeration = this.surface.material.uniforms.exaggeration.value as number, radiusM = this.body.radiusM
    const k = RAD, c = Math.cos(lat * k)
    target.set(c * Math.sin(lon * k), Math.sin(lat * k), c * Math.cos(lon * k))
    let r = this.referenceRadius(target.x,target.y,target.z,1)
    if (exaggeration !== 0 && (point.elevationM !== undefined || this.terrain)) {
      const elevation = point.elevationM ?? sampleElevation(this.terrain!, lon, lat) ?? 0
      r += Math.max(-.2, elevation / radiusM * exaggeration)
    }
    r += (point.liftM ?? 0) / radiusM
    return target.multiplyScalar(r)
  }
  /**
   * Planet-local radii that bound the drawn surface: no part of the mesh lies outside `outer`, and the closed
   * mesh encloses the ball of radius `inner` (lowest displacement less the chord sag of the current tessellation).
   * `cellDegrees` is the terrain grid spacing (0 without terrain), `meshEdgeDegrees` the longest triangle edge.
   */
  surfaceBounds(): {inner: number; outer: number; cellDegrees: number; meshEdgeDegrees: number} {
    const exaggeration = this.surface.material.uniforms.exaggeration.value as number, radiusM = this.body.radiusM
    let low = 0, high = 0, cellDegrees = 0
    if (this.terrain && exaggeration !== 0) {
      const [min, max] = elevationRange(this.terrain), g = this.terrain
      for (const e of [min, max]) {const d = Math.max(-.2, e / radiusM * exaggeration); low = Math.min(low, d); high = Math.max(high, d)}
      cellDegrees = Math.max((g.bounds[2] - g.bounds[0]) / Math.max(1, g.width - 1), (g.bounds[3] - g.bounds[1]) / Math.max(1, g.height - 1))
    }
    const {widthSegments, heightSegments} = (this.sphere.geometry as THREE.SphereGeometry).parameters
    const edge = this.lodMode === 'quadtree' ? quadtreeEdge() : Math.hypot(2 * Math.PI / widthSegments, Math.PI / heightSegments)
    return {inner: (this.minAxis + low) * sagOf(edge), outer: 1 + high, cellDegrees, meshEdgeDegrees: edge * 180 / Math.PI}
  }
  private vertexRadii?: {grid?: ElevationGrid; exaggeration: number; radiusM: number; geometry: THREE.BufferGeometry; radii: Float64Array}
  /**
   * Radius of the drawn surface under a planet-local direction. In 'sphere' LOD this is the displaced sphere
   * mesh itself (its triangles, vertices displaced by the bilinear sample as the vertex shader does); in
   * 'quadtree' LOD, whose chunks change with the view, it is the bilinear elevation model.
   */
  surfaceRadiusAt(direction: THREE.Vector3): number {
    const r = direction.length()
    if (this.lodMode === 'quadtree') return this.modelRadius(direction.x, direction.y, direction.z, r)
    const {W, H} = this.meshVertices(), [ix, iy] = this.meshCell(direction)
    const [a, b, c, d, n, e1, e2, m] = meshScratch
    this.meshVertex(ix + 1, iy, a); this.meshVertex(ix, iy, b); this.meshVertex(ix, iy + 1, c); this.meshVertex(ix + 1, iy + 1, d)
    let best = Infinity
    for (const [p, q, w] of iy === 0 ? [[b, c, d]] : iy === H - 1 ? [[a, b, d]] : [[a, b, d], [b, c, d]]) {
      n.crossVectors(e1.subVectors(q, p), e2.subVectors(w, p))
      const denominator = n.dot(direction)
      if (Math.abs(denominator) < 1e-15) continue
      const radius = n.dot(p) / denominator * r
      // The direction passes through this triangle when it is on the inner side of its three edges.
      const s1 = m.crossVectors(p, q).dot(direction), s2 = m.crossVectors(q, w).dot(direction), s3 = m.crossVectors(w, p).dot(direction)
      if ((s1 >= -1e-12 && s2 >= -1e-12 && s3 >= -1e-12) || (s1 <= 1e-12 && s2 <= 1e-12 && s3 <= 1e-12)) return radius
      best = Math.min(best, radius)
    }
    return Number.isFinite(best) ? best : this.modelRadius(direction.x, direction.y, direction.z, r)
  }
  /**
   * Whether the segment between two planet-local points meets the drawn surface before reaching `to`
   * (the last `1e-6` of it excluded). Exact against the triangles of the displaced sphere mesh in 'sphere'
   * LOD, up to the GPU's float precision and texture filtering; `undefined` in 'quadtree' LOD.
   */
  sightBlocked(from: THREE.Vector3, to: THREE.Vector3): boolean | undefined {
    if (this.lodMode !== 'sphere') return undefined
    const {W, H} = this.meshVertices(), outer = this.surfaceBounds().outer
    const d = new THREE.Vector3().subVectors(to, from), lengthSq = d.lengthSq()
    if (!(lengthSq > 0)) return false
    // Only the part of the segment inside the outer radius can meet the mesh.
    const b = from.dot(d), c = from.lengthSq() - outer * outer, disc = b * b - lengthSq * c
    if (disc < 0) return false
    const start = Math.max(0, (-b - Math.sqrt(disc)) / lengthSq), end = Math.min(1, (-b + Math.sqrt(disc)) / lengthSq)
    if (end <= start) return false
    const p = new THREE.Vector3(), q = new THREE.Vector3(), hit = new THREE.Vector3()
    p.copy(from).addScaledVector(d, start); q.copy(from).addScaledVector(d, end)
    // Walk the cells under the segment: steps of half a row, with every cell of a row a step may cross.
    const row = Math.PI / H, steps = Math.min(16 * H, Math.max(1, Math.ceil(p.angleTo(q) / (row / 2))))
    const cells = new Set<number>(), point = new THREE.Vector3()
    let previous: [number, number] | undefined
    for (let i = 0; i <= steps; i++) {
      point.copy(from).addScaledVector(d, start + (end - start) * i / steps)
      const [ix, iy] = this.meshCell(point)
      const span = previous ? Math.abs(THREE.MathUtils.euclideanModulo(ix - previous[0] + W / 2, W) - W / 2) : 0
      previous = [ix, iy]
      for (let y = Math.max(0, iy - 1); y <= Math.min(H - 1, iy + 1); y++) {
        const all = y === 0 || y === H - 1, reach = span + 1
        if (all || 2 * reach + 1 >= W) {for (let x = 0; x < W; x++) cells.add(y * W + x); continue}
        for (let x = ix - reach; x <= ix + reach; x++) cells.add(y * W + THREE.MathUtils.euclideanModulo(x, W))
      }
    }
    const ray = new THREE.Ray(from, d.clone().normalize()), length = Math.sqrt(lengthSq)
    const [va, vb, vc, vd] = meshScratch
    for (const cell of cells) {
      const ix = cell % W, iy = (cell - ix) / W
      this.meshVertex(ix + 1, iy, va); this.meshVertex(ix, iy, vb); this.meshVertex(ix, iy + 1, vc); this.meshVertex(ix + 1, iy + 1, vd)
      for (const [x, y, z] of iy === 0 ? [[vb, vc, vd]] : iy === H - 1 ? [[va, vb, vd]] : [[va, vb, vd], [vb, vc, vd]]) {
        if (ray.intersectTriangle(x, y, z, false, hit) && hit.distanceTo(from) < length * (1 - 1e-6)) return true
      }
    }
    return false
  }
  private modelRadius(x: number, y: number, z: number, length: number) {
    const exaggeration = this.surface.material.uniforms.exaggeration.value as number
    const reference = this.referenceRadius(x,y,z,length)
    if (!this.terrain || exaggeration === 0) return reference
    const lon = Math.atan2(x, z) * 180 / Math.PI, lat = Math.asin(THREE.MathUtils.clamp(y / length, -1, 1)) * 180 / Math.PI
    return reference + Math.max(-.2, (sampleElevation(this.terrain, lon, lat) ?? 0) / this.body.radiusM * exaggeration)
  }
  // Displaced radii of the sphere mesh's vertices, filled as they are asked for.
  private meshVertices() {
    const exaggeration = this.surface.material.uniforms.exaggeration.value as number, grid = exaggeration !== 0 ? this.terrain : undefined
    const geometry = this.sphere.geometry as THREE.SphereGeometry, {widthSegments: W, heightSegments: H} = geometry.parameters
    let cache = this.vertexRadii
    if (!cache || cache.grid !== grid || cache.exaggeration !== exaggeration || cache.radiusM !== this.body.radiusM || cache.geometry !== geometry)
      cache = this.vertexRadii = {grid, exaggeration, radiusM: this.body.radiusM, geometry, radii: new Float64Array(geometry.getAttribute('position').count).fill(NaN)}
    return {W, H, cache}
  }
  private meshVertex(ix: number, iy: number, out: THREE.Vector3) {
    const {W, cache} = this.meshVertices(), i = iy * (W + 1) + ix
    out.fromBufferAttribute(cache.geometry.getAttribute('position'), i)
    const length = out.length()
    let radius = cache.radii[i]
    if (radius !== radius) radius = cache.radii[i] = this.modelRadius(out.x, out.y, out.z, length)
    return out.multiplyScalar(radius / length)
  }
  // SphereGeometry: x = -cos φ sin θ, y = cos θ, z = sin φ sin θ, with u = φ / 2π and v = θ / π.
  private meshCell(direction: THREE.Vector3): [number, number] {
    const {W, H} = this.meshVertices(), r = direction.length()
    const v = Math.acos(THREE.MathUtils.clamp(direction.y / r, -1, 1)) / Math.PI
    const u = THREE.MathUtils.euclideanModulo(Math.atan2(direction.z, -direction.x) / (2 * Math.PI), 1)
    return [Math.min(W - 1, Math.floor(u * W)), Math.min(H - 1, Math.floor(v * H))]
  }
  /** The surface LOD mode. */
  get lod() {return this.lodMode}
  /** The terrain grid the surface is drawn with (not copied: treat as read-only). */
  get elevationGrid(): ElevationGrid | undefined {return this.terrain}
  /** Whether a terrain grid currently displaces the mesh. */
  get displaced() {return !!this.terrain && this.surface.material.uniforms.exaggeration.value !== 0}
  private surfacePoint(coordinates: Position): THREE.Vector3 {
    const lonLat = coordinates as LonLat, v = unitPosition(lonLat)
    const h = this.terrain ? sampleElevation(this.terrain, ...lonLat) : 0
    return v.multiplyScalar(this.referenceRadius(v.x,v.y,v.z,1) + .002 +
      Math.max(-.19, (h ?? 0) / this.planet.radiusM * this.surface.material.uniforms.exaggeration.value))
  }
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
      const triangles = triangulate(coordinates, holes), vertices: number[] = []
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
  dispose() {disposeGroup(this.vectors); this.pointBatch = undefined; this.pointIndices.clear(); this.labels.length = 0; this.vectorLayers = []; this.terrain = undefined; this.sphere.geometry.dispose(); for (const mesh of this.chunks.values()) mesh.geometry.dispose(); this.chunks.clear(); this.setAtmosphere(null); this.surface.dispose(); this.clear()}
}
export function applyCamera(camera: THREE.PerspectiveCamera, view: Camera) {camera.position.copy(unitPosition([view.longitude, view.latitude])).multiplyScalar(1 + 4 / 2 ** (view.zoom - 1)); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()}

export {createPlanetRings} from './planetRings'
export type {RingProfile} from '../gpu/ringProfile'
