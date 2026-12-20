import type {Production} from './scene'

const srgbToLinear = /* @__PURE__ */ Uint8Array.from({length:256}, (_,i) => {
  const c = i/255
  return Math.round(255*(c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4))
})

/** glTF 2.0, metres, Y north, Z at longitude zero. Store linear RGB with 4-byte alignment. */
export function glb(scene: Production) {
  const {meshes, materials, accessors, blocks} = glbMesh(scene)
  return packGlb({
    asset: {version: '2.0', generator: 'Orbcraft'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes, materials, accessors,
    extras: {source: scene.source, radiusM: scene.settings.radiusM, missingSamples: scene.missing},
  }, blocks)
}

/** The planet mesh shared by GLB writers: mesh 0, material 0, accessors and blocks 0 to 3, in metres. */
export function glbMesh(scene: Production) {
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
  return {
    meshes: [{primitives: [{attributes: {POSITION: 0, NORMAL: 1, COLOR_0: 2}, indices: 3, material: 0}]}],
    materials: [{pbrMetallicRoughness: {metallicFactor: 0, roughnessFactor: .84}}],
    accessors: [
      {bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', min, max},
      {bufferView: 1, componentType: 5126, count: vertices, type: 'VEC3'},
      {bufferView: 2, componentType: 5121, count: vertices, type: 'VEC4', normalized: true},
      {bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR'},
    ] as Record<string,unknown>[],
    blocks: [{data: positions, target: 34962}, {data: normals, target: 34962}, {data: linear, target: 34962}, {data: indices, target: 34963}] as GlbBlock[],
  }
}

export interface GlbBlock {data: ArrayBufferView; target?: number}

/**
 * Binary glTF container shared by every GLB writer. Each block becomes one 4-byte aligned buffer view,
 * in order; `json.bufferViews` and `json.buffers` are filled in here.
 */
export function packGlb(json: Record<string,unknown>, blocks: readonly GlbBlock[]) {
  let byteLength = 0
  const bufferViews = blocks.map(({data,target}) => {
    const byteOffset = byteLength
    byteLength += (data.byteLength+3)&~3
    return target ? {buffer: 0, byteOffset, byteLength: data.byteLength, target} : {buffer: 0, byteOffset, byteLength: data.byteLength}
  })
  const text = new TextEncoder().encode(JSON.stringify({...json, buffers: [{byteLength}], bufferViews}))
  const padded = (text.length+3)&~3
  const out = new Uint8Array(28+padded+byteLength), view = new DataView(out.buffer)
  const write = (at: number, n: number) => view.setUint32(at,n,true)
  write(0,0x46546c67); write(4,2); write(8,out.length)
  write(12,padded); write(16,0x4e4f534a)
  out.fill(32,20,20+padded)
  out.set(text,20)
  write(20+padded,byteLength); write(24+padded,0x004e4942)
  blocks.forEach(({data},i) => out.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength),28+padded+bufferViews[i].byteOffset))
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
