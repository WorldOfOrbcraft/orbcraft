import {ECLIPSE_CAPACITY, eclipseGLSL} from '../gpu/eclipse'
import {cloudImageGLSL} from '../gpu/cloudImage'
import * as THREE from 'three'
import {ringSampling} from '../gpu/ringProfile'
import {gridEditRuns, type ElevationGrid, type GridRun} from '../terrain/grid'
import type {ImageryGrid, SurfaceLayer} from '../core/scene'
import {elevationPalette, scalarPaletteTable, type ElevationPalette, type PaletteColor} from '../terrain/palette'
import {RELIEF_HILLSHADE, type HillshadeStyle} from '../terrain/hillshade'
import {createSurfaceImageSlot, surfaceImageGLSL, type SurfaceImageSource} from './surfaceImage'
/** Most elevation palette stops the GPU terrain accepts. */
export const MAX_GPU_PALETTE_STOPS = 16
const srgb = (color: THREE.ColorRepresentation): PaletteColor => {
  const c = new THREE.Color(color).getRGB({r: 0, g: 0, b: 0}, THREE.SRGBColorSpace)
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)]
}
const gridGLSL = `
vec2 gridLonLat(vec3 n) {
  return degrees(vec2(atan(n.x,n.z),asin(clamp(n.y,-1.,1.))));
}
vec3 gridUV(vec2 coord, vec4 box, vec2 size) {
  float lon=coord.x, lat=coord.y;
  if(lon<box.x||lon>box.z)lon += 360. * floor(((box.x+box.z)*.5-lon)/360.+.5);
  vec2 q = vec2((lon-box.x)/(box.z-box.x),(box.w-lat)/(box.w-box.y));
  float valid = step(0.,q.x)*step(q.x,1.)*step(0.,q.y)*step(q.y,1.);
  return vec3((clamp(q,0.,1.)*(size-1.)+.5)/size,valid);
}`
export function gridTexture(grid: ElevationGrid): THREE.DataTexture {
  const data = new Float32Array(grid.values.length * 2)
  const texture = new THREE.DataTexture(data, grid.width, grid.height, THREE.RGFormat, THREE.FloatType)
  writeGridTexture(texture, grid)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}
function writeGridTexture(texture: THREE.DataTexture, grid: ElevationGrid, runs?: readonly GridRun[]) {
  const data = texture.image.data as Float32Array
  for (const {start, count} of runs ?? [{start: 0, count: grid.values.length}]) {
    for (let i = start; i < start + count; i++) {
      const value = grid.values[i], valid = Number.isFinite(value) && value !== grid.noData
      data[i * 2] = valid ? value : 0
      data[i * 2 + 1] = +valid
    }
  }
}
function paletteTexture(layer: Exclude<SurfaceLayer, {kind: 'imagery'}>): THREE.DataTexture {
  const rows = layer.kind === 'classes' ? 64 : 4
  const values = new Uint8Array(64 * rows * 4)
  if (layer.kind === 'classes') {
    for (const [key, color] of Object.entries(layer.colors)) {const id = Number(key); if (!Number.isInteger(id) || id < 0 || id >= 4096) throw Error('Class id must be an integer from 0 to 4095'); values.set([...srgb(color), 255], id * 4)}
  } else {
    // sRGB bytes interpolated in sRGB, as the CPU compositor does; the shader decodes them.
    scalarPaletteTable(layer.palette.map(srgb), 256, values)
  }
  const texture = new THREE.DataTexture(values, 64, rows)
  texture.minFilter = texture.magFilter = THREE.NearestFilter; texture.needsUpdate = true; return texture
}
function imageryTexture(grid: ImageryGrid): THREE.DataTexture {
  const premultiplied = new Uint8Array(grid.rgba.length)
  for (let i = 0; i < grid.rgba.length; i += 4) {
    const alpha = grid.rgba[i + 3]
    for (let c = 0; c < 3; c++) premultiplied[i + c] = Math.round(grid.rgba[i + c] * alpha / 255)
    premultiplied[i + 3] = alpha
  }
  const texture = new THREE.DataTexture(premultiplied, grid.width, grid.height)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}
/** Colours of the GPU terrain; each call replaces the whole style (omitted fields take their defaults). */
export interface SurfaceTerrainStyle {
  /** A registered palette name or stops (default 'relief'), coloured by elevation − sea level. */
  palette?: string | ElevationPalette
  /** Hillshade (default off); `true` is the relief preset. */
  hillshade?: boolean | HillshadeStyle
  /** Hillshade values below sea level too (default false: land only, as `renderTerrain`
   * and `shadedElevationGrid`). For a body without a sea, set it instead of lowering the sea level. */
  shadeSea?: boolean
}
const emptyGrid: ElevationGrid = {width: 2, height: 2, values: new Float32Array(4), bounds: [-180, -90, 180, 90]}
const uploadTileSize = 16
export function createSurfaceMaterial() {
  const empty = gridTexture(emptyGrid), uniforms: Record<string, THREE.IUniform> = {
    ocCasterCount: {value: 0}, ocParallax: {value: 0}, ocSun: {value: new Float32Array(4)}, ocCasters: {value: new Float32Array(4*ECLIPSE_CAPACITY)},
    inverseAxesSq: {value: new THREE.Vector3(1,1,1)},
    ocRingBands: {value: empty}, ocRingRange: {value: new THREE.Vector3()},
    terrain: {value: empty}, terrainBox: {value: new THREE.Vector4(-180, -90, 180, 90)}, terrainSize: {value: new THREE.Vector2(2, 2)},
    radiusM: {value: 1}, exaggeration: {value: 1}, seaLevel: {value: 0}, lighting: {value: 1}, solarLight: {value: 0}, lightDirection: {value: new THREE.Vector3(-1, 1, 2).normalize()}, baseColor: {value: new THREE.Color('#31546d')}, hasTerrain: {value: 0}, hasLayers: {value: 0},
    terrainStops: {value: Array.from({length: MAX_GPU_PALETTE_STOPS}, () => new THREE.Vector4())}, terrainStopCount: {value: 0},
    hillLight: {value: new THREE.Vector3()}, hillClamp: {value: new THREE.Vector3()}, hillshadeOn: {value: 0}, shadeSea: {value: 0},
  }
  for (let i = 0; i < 4; i++) {
    uniforms[`overlay${i}`] = {value: empty}; uniforms[`palette${i}`] = {value: empty}
    uniforms[`next${i}`] = {value: empty}; uniforms[`mix${i}`] = {value: 0}
    uniforms[`nextBox${i}`] = {value: new THREE.Vector4()}; uniforms[`nextSize${i}`] = {value: new THREE.Vector2()}
    uniforms[`box${i}`] = {value: new THREE.Vector4(-180, -90, 180, 90)}; uniforms[`size${i}`] = {value: new THREE.Vector2(2, 2)}
    uniforms[`style${i}`] = {value: new THREE.Vector4(0, 0, 1, 0)}
  }
  const image = createSurfaceImageSlot(uniforms, empty)
  const clouds = createSurfaceImageSlot(uniforms,empty,'cloudImage')
  const declarations = Array.from({length: 4}, (_, i) => `uniform sampler2D overlay${i}, palette${i}, next${i}; uniform vec4 box${i}, style${i}, nextBox${i}; uniform vec2 size${i}, nextSize${i}; uniform float mix${i};`).join('\n')
  const overlays = Array.from({length: 4}, (_, i) => `if(style${i}.w>0.){
    vec3 q=gridUV(coord,box${i},size${i}); if(q.z>0.){vec4 value=texture2D(overlay${i},q.xy); vec4 style=style${i};
    if(style.x>2.5){
      if(value.a>0.)color=mix(color,sRGBTransferEOTF(vec4(value.rgb/value.a,1.)).rgb,value.a*style.w);
    }else{
    if(mix${i}>0.){vec3 qb=gridUV(coord,nextBox${i},nextSize${i});vec4 other=texture2D(next${i},qb.xy);
    value.r=mix(value.r,other.r,mix${i});value.g=min(value.g,other.g)*qb.z;}
    float id=style.x<1.5?floor(clamp((value.r-style.y)/(style.z-style.y),0.,1.)*255.+.5):floor(value.r+.5);
    vec4 c=texture2D(palette${i},vec2((mod(id,64.)+.5)/64.,(floor(id/64.)+.5)/(style.x<1.5?4.:64.)));
    color=mix(color,sRGBTransferEOTF(vec4(c.rgb,1.)).rgb,step(.999,value.g)*c.a*style.w);
    }
    }
  }`).join('\n')
  const material = new THREE.ShaderMaterial({uniforms, vertexShader: `
    uniform sampler2D terrain; uniform vec4 terrainBox; uniform vec2 terrainSize; uniform float radiusM,exaggeration,hasTerrain;
    uniform vec3 inverseAxesSq;
    varying vec3 direction; varying float radialOffset; varying vec3 cloudEye; ${gridGLSL}
    void main(){vec3 n=normalize(position); direction=n;
    float ref=inversesqrt(dot(n*n,inverseAxesSq));
    float r=length(position)*ref;
    if(hasTerrain>0. && exaggeration!=0.){
      vec3 q=gridUV(gridLonLat(n),terrainBox,terrainSize); vec4 h=texture2D(terrain,q.xy);
      float elevation=h.r*q.z*step(.999,h.g); r+=max(-.2,elevation/radiusM*exaggeration);
    }
    radialOffset=r-ref;
    vec4 viewPosition=modelViewMatrix*vec4(n*r,1.);
    cloudEye=(isOrthographic?vec3(0.,0.,1.):-viewPosition.xyz)*mat3(modelViewMatrix);
    gl_Position=projectionMatrix*viewPosition;}
  `, fragmentShader: `
    precision highp float; uniform sampler2D terrain; uniform vec4 terrainBox; uniform vec2 terrainSize;
    uniform vec3 inverseAxesSq;
    varying float radialOffset; varying vec3 cloudEye;
    uniform float seaLevel,lighting,solarLight,hasTerrain,hasLayers,radiusM,exaggeration,terrainStopCount,hillshadeOn,shadeSea; uniform vec3 lightDirection,baseColor,hillLight,hillClamp;
    uniform vec4 terrainStops[${MAX_GPU_PALETTE_STOPS}]; varying vec3 direction; ${declarations} ${gridGLSL} ${surfaceImageGLSL} ${cloudImageGLSL} ${ringSampling} ${eclipseGLSL}
    // Elevation palette and hillshade: the contracts of src/terrain/palette.ts and hillshade.ts.
    vec3 terrainColor(float e){
      vec3 color=terrainStops[0].rgb;
      if(e<=terrainStops[0].w)return color;
      for(int i=1;i<${MAX_GPU_PALETTE_STOPS};i++){
        if(float(i)>=terrainStopCount)break;
        vec4 lo=terrainStops[i-1],hi=terrainStops[i];
        if(e<=hi.w)return mix(lo.rgb,hi.rgb,(e-lo.w)/(hi.w-lo.w));
        color=hi.rgb;
      }
      return color;
    }
    float terrainAt(vec2 c,out float ok){vec3 q=gridUV(c,terrainBox,terrainSize);vec4 h=texture2D(terrain,q.xy);ok=q.z*step(.999,h.g);return h.r;}
    float terrainSlope(float lo,float okLo,float hi,float okHi,float center,float run){
      if(okLo>0.&&okHi>0.)return (hi-lo)/(2.*run);
      if(okLo>0.)return (center-lo)/run;
      if(okHi>0.)return (hi-center)/run;
      return 0.;
    }
    float terrainShade(vec2 c,float center){
      vec2 stepDeg=(terrainBox.zw-terrainBox.xy)/(terrainSize-1.);
      float metres=radians(1.)*radiusM,eastWest=metres*max(cos(radians(c.y)),.02);
      float okW,okE,okS,okN;
      float w=terrainAt(c-vec2(stepDeg.x,0.),okW),e=terrainAt(c+vec2(stepDeg.x,0.),okE);
      float se=0.,sn=0.;
      bool fullSlope=hillClamp.z>0.;
      bool bothSides=okW*okE>0.;
      if(fullSlope){
        float s=terrainAt(c-vec2(0.,stepDeg.y),okS),nn=terrainAt(c+vec2(0.,stepDeg.y),okN);
        se=terrainSlope(w,okW,e,okE,center,stepDeg.x*eastWest);
        sn=terrainSlope(s,okS,nn,okN,center,stepDeg.y*metres);
      }else if(bothSides){
        se=(e-w)/(2.*stepDeg.x*eastWest);
      }
      se*=exaggeration;sn*=exaggeration;
      // East-west lighting needs both neighbours. Keep a single return path for ANGLE's HLSL translation.
      return fullSlope||bothSides?clamp((hillLight.z-hillLight.x*se-hillLight.y*sn)/sqrt(1.+se*se+sn*sn),hillClamp.x,hillClamp.y):1.;
    }
    void main(){vec3 n=normalize(direction);vec3 color=baseColor;
    // Measured image: sampled here, in uniform control flow, for its derivatives; drawn over the terrain colours.
    vec4 measured=vec4(0.);
    if(hasSurfaceImage>0.)measured=surfaceImageSample(n);
    if(hasTerrain+hasLayers+hasSurfaceImage>0.){
    vec2 coord=gridLonLat(n);
    if(hasTerrain>0.){
    vec3 q=gridUV(coord,terrainBox,terrainSize);vec4 h=texture2D(terrain,q.xy);
    float elevation=h.r-seaLevel;
    vec3 srgb=terrainColor(elevation);
    if(hillshadeOn>0.&&(elevation>=0.||shadeSea>0.))srgb*=terrainShade(coord,h.r);
    // Palettes are sRGB bytes (as on Canvas): shade there, then decode to the linear working space.
    color=mix(baseColor,sRGBTransferEOTF(vec4(min(srgb,1.),1.)).rgb,q.z*step(.999,h.g));
    }
    // Already linear (sRGB texture); straight alpha lets the colours below show through.
    if(hasSurfaceImage>0.)color=mix(color,measured.rgb,measured.a);
    if(hasLayers>0.){
      ${overlays}
    }
    }
    float sunVisible=1.; vec3 ambient=color*.002;
    if(lighting>0.){
      if(solarLight>0.){
        // Derivatives of an interpolated unit direction contain the mesh facets.
        // Differentiate only relief. The analytic ellipsoid normal keeps
        // the terminator smooth even where the observed mosaic has gaps.
        float ref=inversesqrt(dot(n*n,inverseAxesSq));
        vec3 baseNormal=n*inverseAxesSq;
        vec3 norm=normalize(baseNormal);
        if(hasTerrain>0. && exaggeration!=0.){
          vec3 dx=dFdx(n), dy=dFdy(n), a=cross(dy,n), b=cross(n,dx);
          float det=dot(dx,a);
          if(abs(det)>1e-17){
            vec3 gradient=(dFdx(radialOffset)*a+dFdy(radialOffset)*b)/det;
            norm=normalize(ref*ref*ref*baseNormal+radialOffset*n-gradient);
          }
        }
        // Lambert illumination in linear RGB. Integrate a pixel-wide ramp
        // across the terminator, retaining a small display floor on the night side.
        float mu=dot(norm,lightDirection);
        float halfWidth=clamp(.5*fwidth(mu),.0002,.025);
        float rise=clamp(mu+halfWidth,0.,2.*halfWidth);
        float flux=rise*rise/(4.*halfWidth)+max(0.,mu-halfWidth);
        if (ocRingRange.x > 0.) {
          float width = max(.0001, length(fwidth(n)));
          float direct = ocRingTransmission(n*(ref+radialOffset), vec3(0.,1.,0.), lightDirection, width);
          flux *= .07 + .93 * direct;
        }
        if(ocCasterCount>0 && mu>-.1)sunVisible=ocVisibility(n*(ref+radialOffset));
        color*=.002+.998*flux;
      }else{
        vec3 norm=normalize(cross(dFdx(direction),dFdy(direction)));if(dot(norm,n)<0.)norm=-norm;
        color*=mix(1.,.55+.45*max(dot(norm,lightDirection),0.),lighting);
      }
    }
    if(hasCloudImage>0.)color=ocCloudFilm(color,n,normalize(cloudEye),lighting>0.?lightDirection:n);
    if(sunVisible<1.)color=mix(ambient,color,sunVisible);
    gl_FragColor=vec4(color,1.);
    #include <colorspace_fragment>
    }
  `})
  let terrainTexture = empty, terrainGrid: ElevationGrid | undefined
  let patchSource = empty, revision = 0, patchBase = 0, rendered = false
  const patchTiles = new Set<number>()
  const renderedRevision = new WeakMap<THREE.WebGLRenderer, number>()
  const region = new THREE.Box2()
  material.onBeforeRender = renderer => {
    image.prepare(renderer)
    clouds.prepare(renderer)
    if (terrainTexture === empty) return
    const previous = renderedRevision.get(renderer)
    if (previous === revision) return
    if (previous !== undefined && previous >= patchBase && patchTiles.size) {
      const {width, height} = terrainGrid!
      const columns = Math.ceil(width / uploadTileSize)
      const tiles = [...patchTiles].sort((a, b) => a - b)
      // Merge matching spans down consecutive rows. Keep gaps intact so
      // separate brush strokes never upload the rectangle between them.
      const spans = new Map<number, {x:number; right:number; y:number; bottom:number}>()
      const rectangles: {x:number; right:number; y:number; bottom:number}[] = []
      for (let i = 0; i < tiles.length; i++) {
        const first = tiles[i], row = Math.floor(first / columns)
        while (tiles[i+1] === tiles[i]+1 && Math.floor(tiles[i+1]/columns) === row) i++
        const x = first % columns, right = tiles[i] % columns + 1
        const previous = spans.get(x)
        if (previous && previous.right === right && previous.bottom === row) previous.bottom++
        else {
          const rect = {x, right, y:row, bottom:row+1}
          rectangles.push(rect)
          spans.set(x, rect)
        }
      }
      for (const {x, right, y, bottom} of rectangles) {
        region.min.set(x * uploadTileSize, y * uploadTileSize)
        region.max.set(Math.min(width, right * uploadTileSize), Math.min(height, bottom * uploadTileSize))
        renderer.copyTextureToTexture(patchSource, terrainTexture, region, region.min)
      }
    } else {
      terrainTexture.needsUpdate = true
      renderer.initTexture(terrainTexture)
    }
    renderedRevision.set(renderer, revision)
    rendered = true
  }
  const grids = {scalar: new Map<ElevationGrid, THREE.DataTexture>(), classes: new Map<ElevationGrid, THREE.DataTexture>()}
  const images = new Map<ImageryGrid, THREE.DataTexture>()
  const palettes = new Map<string, THREE.DataTexture>()
  function overlayTexture(grid: ElevationGrid, kind: keyof typeof grids) {
    let texture = grids[kind].get(grid)
    if (!texture) {
      texture = gridTexture(grid)
      if (kind === 'classes') texture.minFilter = texture.magFilter = THREE.NearestFilter
      grids[kind].set(grid, texture)
    }
    return texture
  }
  function setTerrainStyle(style: SurfaceTerrainStyle = {}) {
    const stops = elevationPalette(style.palette)
    if (stops.length > MAX_GPU_PALETTE_STOPS) throw Error(`The GPU terrain accepts up to ${MAX_GPU_PALETTE_STOPS} palette stops`)
    stops.forEach(([value, [r, g, b]], i) => (uniforms.terrainStops.value as THREE.Vector4[])[i].set(r / 255, g / 255, b / 255, value))
    uniforms.terrainStopCount.value = stops.length
    const hill = style.hillshade === true ? RELIEF_HILLSHADE : style.hillshade || undefined
    uniforms.hillshadeOn.value = +!!hill
    uniforms.shadeSea.value = +!!style.shadeSea
    if (hill) {uniforms.hillLight.value.set(...hill.light); uniforms.hillClamp.value.set(hill.clamp[0], hill.clamp[1], hill.slope === 'east-west' ? 0 : 1)}
  }
  setTerrainStyle()
  function prune<K>(cache: Map<K, THREE.DataTexture>, used: Set<THREE.DataTexture>) {
    for (const [key, texture] of cache) if (!used.has(texture)) {texture.dispose(); cache.delete(key)}
  }
  return {
    material,
    /** Palette (default 'relief', as on Canvas maps), hillshade (default off) and whether the sea is shaded (default no). */
    setTerrainStyle,
    setTerrain(grid: ElevationGrid | undefined, radiusM: number) {
      const next = grid ?? emptyGrid
      const runs = gridEditRuns(terrainGrid, next)
      if (rendered || !runs) {
        patchTiles.clear()
        patchBase = runs ? revision : revision + 1
      }
      rendered = false
      revision++
      if (!grid) {
        if (terrainTexture !== empty) terrainTexture.dispose()
        terrainTexture = empty
        patchSource = empty
      } else if (terrainTexture !== empty && terrainTexture.image.width === next.width && terrainTexture.image.height === next.height) {
        writeGridTexture(terrainTexture, next, runs)
        if (runs) {
          const columns = Math.ceil(next.width / uploadTileSize)
          for (const {start, count} of runs) {
            const end = start + count
            for (let at = start; at < end;) {
              const x = at % next.width, row = Math.floor(at / next.width / uploadTileSize)
              const length = Math.min(end - at, next.width - x)
              const last = Math.floor((x + length - 1) / uploadTileSize)
              for (let col = Math.floor(x / uploadTileSize); col <= last; col++) patchTiles.add(row * columns + col)
              at += length
            }
          }
        }
      } else {
        if (terrainTexture !== empty) terrainTexture.dispose()
        terrainTexture = gridTexture(next)
        // A CPU-only source keeps RG32F and lets Three upload the requested rectangle.
        patchSource = new THREE.DataTexture(terrainTexture.image.data, next.width, next.height, THREE.RGFormat, THREE.FloatType)
      }
      terrainGrid = grid
      uniforms.terrain.value = terrainTexture; uniforms.terrainBox.value.set(...next.bounds); uniforms.terrainSize.value.set(next.width, next.height); uniforms.radiusM.value = radiusM
      uniforms.hasTerrain.value = +!!grid
    },
    setLayers(layers: readonly SurfaceLayer[]) {
      if (layers.length > 4) throw Error('GPU surface compositor supports up to four simultaneous layers')
      uniforms.hasLayers.value = +layers.some(layer => layer && layer.opacity > 0)
      const used = new Set<THREE.DataTexture>()
      for (let i = 0; i < 4; i++) {
        const layer = layers[i]; uniforms[`style${i}`].value.w = 0; uniforms[`overlay${i}`].value = empty; uniforms[`palette${i}`].value = empty
        uniforms[`mix${i}`].value = 0; uniforms[`next${i}`].value = empty
        if (!layer || !(layer.opacity > 0)) continue
        if (layer.kind === 'imagery') {
          let texture = images.get(layer.grid)
          if (!texture) {texture = imageryTexture(layer.grid); images.set(layer.grid, texture)}
          used.add(texture)
          uniforms[`overlay${i}`].value = texture
          uniforms[`box${i}`].value.set(...layer.grid.bounds); uniforms[`size${i}`].value.set(layer.grid.width, layer.grid.height)
          uniforms[`style${i}`].value.set(3, 0, 1, Math.min(1, layer.opacity))
          continue
        }
        const texture = overlayTexture(layer.grid, layer.kind)
        const key = JSON.stringify(layer.kind === 'scalar' ? layer.palette : layer.colors)
        let palette = palettes.get(key)
        if (!palette) {palette = paletteTexture(layer); palettes.set(key, palette)}
        used.add(texture); used.add(palette)
        if (layer.kind === 'scalar' && layer.blend && layer.blend.mix > 0) {
          const other = layer.blend.grid
          const next = overlayTexture(other, 'scalar')
          used.add(next)
          uniforms[`next${i}`].value = next; uniforms[`mix${i}`].value = layer.blend.mix
          uniforms[`nextBox${i}`].value.set(...other.bounds); uniforms[`nextSize${i}`].value.set(other.width, other.height)
        }
        uniforms[`overlay${i}`].value = texture; uniforms[`palette${i}`].value = palette; uniforms[`box${i}`].value.set(...layer.grid.bounds); uniforms[`size${i}`].value.set(layer.grid.width, layer.grid.height)
        uniforms[`style${i}`].value.set(layer.kind === 'scalar' ? 1 : 2, layer.kind === 'scalar' ? layer.domain[0] : 0, layer.kind === 'scalar' ? layer.domain[1] : 1, layer.opacity)
      }
      prune(grids.scalar, used); prune(grids.classes, used); prune(palettes, used); prune(images, used)
    },
    /**
     * Whole-globe measured image (docs/surface-image.md), or null to clear. Drawn over the base colour and terrain
     * palette and under the surface layers, then lit; the previous texture is disposed. Not copied: keep the
     * source alive (an ImageBitmap unclosed) while it is set, since a restored context uploads it again.
     */
    setImage(source: SurfaceImageSource | null) {image.set(source)},
    /** The current measured image, or null. */
    get image() {return image.image},
    setCloudImage(source: SurfaceImageSource | null) {clouds.set(source)},
    get cloudImage() {return clouds.image},
    dispose() {image.dispose(); clouds.dispose(); terrainTexture.dispose(); if (terrainTexture !== empty) empty.dispose(); prune(grids.scalar, new Set()); prune(grids.classes, new Set()); prune(palettes, new Set()); prune(images, new Set()); material.dispose()},
  }
}
