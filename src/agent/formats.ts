/** Cheap discovery. Keep raster, codecs and mesh writers behind their individual requests. */
export const planetFiles = /* @__PURE__ */ Object.freeze({
  png: 'planet.png', gif:'planet.gif', apng:'planet.apng', svg: 'planet.svg', quad: 'quad.png', storyboard: 'storyboard.png', mp4: 'planet.mp4', webm: 'planet.webm',
  glb: 'planet.glb', animated: 'planet-animated.glb', pbr: 'planet-pbr.glb', obj: 'planet.obj', stl: 'planet.stl',
  print: 'planet-print.stl', unity: 'planet-unity.unitypackage', unreal: 'planet-unreal.glb',
  height: 'height.png', albedo: 'albedo.png', normal: 'normal.png', orm: 'orm.png',
})
export type PlanetFormat = keyof typeof planetFiles
export const modelAssetFormats = ['pbr','albedo','normal','orm'] as const
export function isModelAsset(format: string): format is typeof modelAssetFormats[number] {
  return modelAssetFormats.some(f => f === format)
}
export const videoEncoders = ['libx264', 'h264_nvenc', 'auto'] as const
export const mediaLimits = {
  threads: {type:'integer', minimum:1, maximum:16, description:'CPU video rendering workers for MP4 or WebM.'},
  encoder: {enum:videoEncoders, description:'MP4 only. Default libx264. Auto probes hardware first.'},
  sizeMm: {type:'number', minimum:1, maximum:2000, description:'Print STL longest dimension. Defaults to 100 mm.'},
  diameterM: {type:'number', minimum:0.01, maximum:10000, description:'Unity or Unreal longest dimension. Defaults to 2 m.'},
} as const

export const gasFiles = /* @__PURE__ */ Object.freeze({
  png:'gas.png', quad:'gas-quad.png', storyboard:'gas-storyboard.png', texture:'surface.png', glb:'gas.glb', json:'gas.json',
  gif:'gas.gif', apng:'gas.apng', mp4:'gas.mp4', webm:'gas.webm',
})
export const systemFiles = /* @__PURE__ */ Object.freeze({
  png: 'system.png', storyboard: 'storyboard.png', mp4: 'system.mp4', webm: 'system.webm',
  glb: 'system.glb', animated: 'system-animated.glb', wav: 'motion.wav',
  html: 'system.html', gif: 'system.gif', apng: 'system.apng', soundtrack: 'system-sound.mp4',
  json: 'system.json', csv: 'trajectory.csv',
})

export const mapFiles = /* @__PURE__ */ Object.freeze({svg:'map.svg', geojson:'features.geojson', pdf:'map.pdf', png:'map.png'})
export const hexFiles = /* @__PURE__ */ Object.freeze({svg:'reach.svg',json:'reach.json',csv:'reach.csv'})

const mime: Record<string,string> = {
  png:'image/png',svg:'image/svg+xml',gif:'image/gif',apng:'image/apng',
  glb:'model/gltf-binary',obj:'model/obj',stl:'model/stl',unitypackage:'application/gzip',
  mp4:'video/mp4',webm:'video/webm',wav:'audio/wav',html:'text/html',
  csv:'text/csv',geojson:'application/geo+json',json:'application/json',pdf:'application/pdf',
}
export function mediaType(file:string) {
  return mime[file.slice(file.lastIndexOf('.')+1)] ?? 'application/octet-stream'
}

/** Generated from the same filenames as the writers. No codecs are loaded by discovery. */
export function mediaCatalog() {
  const sources={gas:gasFiles,planet:planetFiles,system:systemFiles,map:mapFiles,hex:hexFiles}
  return Object.fromEntries(Object.entries(sources).map(([kind,files])=>[kind,
    Object.entries(files).map(([format,file])=>({
      format,file,mimeType:mediaType(file),
      requires:kind==='map' && format==='png' ? ['pdftoppm'] :
        ['mp4','webm','soundtrack'].includes(format) ? ['ffmpeg'] : [],
    })),
  ]))
}

export const shotFrames=(count:number)=>[0,1,2,3].map(i=>Math.round(i*(count-1)/3))
