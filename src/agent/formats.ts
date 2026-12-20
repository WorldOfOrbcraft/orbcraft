/** Cheap discovery. Keep raster, codecs and mesh writers behind their individual requests. */
export const planetFiles = /* @__PURE__ */ Object.freeze({
  png: 'planet.png', svg: 'planet.svg', quad: 'quad.png', storyboard: 'storyboard.png', mp4: 'planet.mp4', webm: 'planet.webm',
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
