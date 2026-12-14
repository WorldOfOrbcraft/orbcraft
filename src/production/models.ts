import type {Production} from './scene'

const srgbToLinear = Uint8Array.from({length:256}, (_,i) => {
  const c = i/255
  return Math.round(255*(c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4))
})

/** glTF 2.0, metres, Y north, Z at longitude zero. Store linear RGB with 4-byte alignment. */
export function glb(scene: Production) {
  const {positions, normals, colors, indices} = scene.mesh
  const vertices = positions.length/3
  const linear = new Uint8Array(vertices*4).fill(255)
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity]
  for (let i = 0; i < positions.length; i++) {
    const channel = i%3
    min[channel] = Math.min(min[channel],positions[i])
    max[channel] = Math.max(max[channel],positions[i])
    linear[Math.floor(i/3)*4+channel] = srgbToLinear[colors[i]]
  }
  const blocks = [positions,normals,linear,indices]
  let byteLength = 0
  const bufferViews = blocks.map((block,i) => {
    const byteOffset = byteLength
    byteLength += block.byteLength
    return {buffer: 0, byteOffset, byteLength: block.byteLength, target: i === 3 ? 34963 : 34962}
  })
  const json = new TextEncoder().encode(JSON.stringify({
    asset: {version: '2.0', generator: 'Orbcraft'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0, NORMAL: 1, COLOR_0: 2}, indices: 3, material: 0}]}],
    materials: [{pbrMetallicRoughness: {metallicFactor: 0, roughnessFactor: .84}}],
    buffers: [{byteLength}], bufferViews,
    accessors: [
      {bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', min, max},
      {bufferView: 1, componentType: 5126, count: vertices, type: 'VEC3'},
      {bufferView: 2, componentType: 5121, count: vertices, type: 'VEC4', normalized: true},
      {bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR'},
    ],
    extras: {source: scene.source, radiusM: scene.settings.radiusM, missingSamples: scene.missing},
  }))
  const padded = (json.length+3)&~3
  const out = new Uint8Array(28+padded+byteLength), view = new DataView(out.buffer)
  const write = (at: number, n: number) => view.setUint32(at,n,true)
  write(0,0x46546c67); write(4,2); write(8,out.length)
  write(12,padded); write(16,0x4e4f534a)
  out.fill(32,20,20+padded)
  out.set(json,20)
  write(20+padded,byteLength); write(24+padded,0x004e4942)
  blocks.forEach((block,i) => out.set(new Uint8Array(block.buffer,block.byteOffset,block.byteLength),28+padded+bufferViews[i].byteOffset))
  return out
}

export function obj(scene: Production) {
  const {positions, normals, indices} = scene.mesh
  const lines = ['# Orbcraft • metres • Y north']
  for (const [tag,data] of [['v',positions],['vn',normals]] as const)
    for (let i = 0; i < data.length; i += 3) lines.push([tag,data[i],data[i+1],data[i+2]].join(' '))
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]+1, b = indices[i+1]+1, c = indices[i+2]+1
    lines.push('f '+a+'//'+a+' '+b+'//'+b+' '+c+'//'+c)
  }
  return lines.join('\n')+'\n'
}
