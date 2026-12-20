import type {Production} from './scene'
import type {Texture} from './textures'

/**
 * Pure-TypeScript containers: stored ZIP (3MF, USDZ), KTX2. No platform dependency, so they run in
 * browsers and Node. Node may pass its native `zlib.crc32` as `crc`; both must agree (tested).
 */

// 0.48: a named function under a pure mark; the lib build folds a call in place and the table ran in every bundle.
function crcTable() {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
}
const table = /* @__PURE__ */ crcTable()
/** CRC-32 (IEEE 802.3), the portable fallback for `zlib.crc32`. */
export function crc32(bytes: Uint8Array, crc = 0) {
  let c = ~crc >>> 0
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return ~c >>> 0
}

export interface ZipEntry {name: string; data: Uint8Array}
export interface ZipOptions {
  /** Data offset alignment; USDZ requires 64. */
  align?: number
  crc?: (bytes: Uint8Array) => number
}

/** Uncompressed (stored) ZIP. Names are ASCII paths; offsets stay below 4 GiB (no ZIP64). */
export function zip(entries: readonly ZipEntry[], {align = 1, crc = crc32}: ZipOptions = {}) {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = [], central: Uint8Array[] = []
  let offset = 0
  for (const {name, data} of entries) {
    const path = encoder.encode(name)
    if (!/^[\x21-\x7e][\x20-\x7e]*$/.test(name) || name.includes('\\') || name.startsWith('/')) throw Error('Invalid zip entry: '+name)
    const sum = crc(data)
    const pad = (align - (offset+30+path.length) % align) % align
    const local = new Uint8Array(30+path.length+pad), lv = new DataView(local.buffer)
    lv.setUint32(0,0x04034b50,true); lv.setUint16(4,10,true); lv.setUint32(14,sum,true)
    lv.setUint32(18,data.length,true); lv.setUint32(22,data.length,true)
    lv.setUint16(26,path.length,true); lv.setUint16(28,pad,true)
    local.set(path,30)
    const head = new Uint8Array(46+path.length), cv = new DataView(head.buffer)
    cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,10,true); cv.setUint32(16,sum,true)
    cv.setUint32(20,data.length,true); cv.setUint32(24,data.length,true); cv.setUint16(28,path.length,true)
    cv.setUint32(42,offset,true)
    head.set(path,46)
    parts.push(local,data)
    central.push(head)
    offset += local.length+data.length
    if (offset > 0xffffffff) throw RangeError('Zip exceeds 4 GiB')
  }
  const size = central.reduce((s,c) => s+c.length,0)
  const end = new Uint8Array(22), ev = new DataView(end.buffer)
  ev.setUint32(0,0x06054b50,true); ev.setUint16(8,entries.length,true); ev.setUint16(10,entries.length,true)
  ev.setUint32(12,size,true); ev.setUint32(16,offset,true)
  return concat([...parts,...central,end])
}

/** Read a stored ZIP back (central directory), checking each CRC. */
export function unzip(bytes: Uint8Array, crc = crc32) {
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const end = bytes.length-22
  if (view.getUint32(end,true) !== 0x06054b50) throw Error('Missing zip end record')
  const count = view.getUint16(end+10,true)
  let at = view.getUint32(end+16,true)
  const out = new Map<string,{data: Uint8Array, offset: number}>()
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at,true) !== 0x02014b50) throw Error('Bad zip directory')
    const sum = view.getUint32(at+16,true), length = view.getUint32(at+20,true), nameLength = view.getUint16(at+28,true)
    const local = view.getUint32(at+42,true)
    const name = new TextDecoder().decode(bytes.subarray(at+46,at+46+nameLength))
    const start = local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true)
    const data = bytes.subarray(start,start+length)
    if (crc(data) !== sum) throw Error('Zip CRC mismatch: '+name)
    out.set(name,{data,offset:start})
    at += 46+nameLength+view.getUint16(at+30,true)+view.getUint16(at+32,true)
  }
  return out
}

function concat(parts: readonly Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((s,p) => s+p.length,0))
  let at = 0
  for (const p of parts) { out.set(p,at); at += p.length }
  return out
}

const KTX2_ID = [0xab,0x4b,0x54,0x58,0x20,0x32,0x30,0xbb,0x0d,0x0a,0x1a,0x0a]

/**
 * KTX2 with uncompressed RGBA8 (`VK_FORMAT_R8G8B8A8_SRGB` = 43 or `_UNORM` = 37), no supercompression.
 * `levels[mip][face]`: one face for 2D, six in +X −X +Y −Y +Z −Z order for a cube map. Basis Universal
 * transcoding needs an external encoder (see docs/production-0230.md) and is not produced here.
 */
export function ktx2(levels: readonly (readonly Texture[])[], {srgb = true} = {}) {
  const faces = levels[0]?.length ?? 0
  if (!levels.length || (faces !== 1 && faces !== 6)) throw RangeError('KTX2 needs 1 or 6 faces per level')
  const {width, height} = levels[0][0]
  levels.forEach((level,i) => {
    const w = Math.max(1,width>>i), h = Math.max(1,height>>i)
    if (level.length !== faces || level.some(t => t.width !== w || t.height !== h || t.pixels.length !== w*h*4)) throw RangeError('Invalid KTX2 level '+i)
  })
  if (faces === 6 && width !== height) throw RangeError('Cube faces must be square')
  const dfd = new Uint8Array(92), dv = new DataView(dfd.buffer)
  dv.setUint32(0,92,true); dv.setUint32(4,0,true); dv.setUint32(8,2 | 88 << 16,true)
  dfd[12] = 1; dfd[13] = 1; dfd[14] = srgb ? 2 : 1; dfd[15] = 0
  dfd[20] = 4
  for (let c = 0; c < 4; c++) {
    const at = 28+16*c
    dv.setUint16(at,c*8,true); dfd[at+2] = 7
    dfd[at+3] = c === 3 ? (srgb ? 0x1f : 0x0f) : c
    dv.setUint32(at+8,0,true); dv.setUint32(at+12,255,true)
  }
  const kv = new TextEncoder().encode('KTXwriter\0Orbcraft\0')
  const kvd = new Uint8Array(4+((kv.length+3)&~3))
  new DataView(kvd.buffer).setUint32(0,kv.length,true)
  kvd.set(kv,4)
  const indexEnd = 80+24*levels.length
  const dfdOffset = indexEnd, kvdOffset = dfdOffset+dfd.length
  let dataOffset = kvdOffset+kvd.length
  const placement: {offset: number, length: number}[] = new Array(levels.length)
  const order = levels.map((_,i) => i).reverse()
  for (const i of order) {
    dataOffset = (dataOffset+3)&~3
    const length = levels[i].reduce((s,t) => s+t.pixels.length,0)
    placement[i] = {offset: dataOffset, length}
    dataOffset += length
  }
  const out = new Uint8Array(dataOffset), view = new DataView(out.buffer)
  out.set(KTX2_ID,0)
  const u32 = [srgb ? 43 : 37, 1, width, height, 0, 0, faces, levels.length, 0, dfdOffset, dfd.length, kvdOffset, kvd.length]
  u32.forEach((v,i) => view.setUint32(12+4*i,v,true))
  levels.forEach((_,i) => {
    view.setBigUint64(80+24*i,BigInt(placement[i].offset),true)
    view.setBigUint64(88+24*i,BigInt(placement[i].length),true)
    view.setBigUint64(96+24*i,BigInt(placement[i].length),true)
  })
  out.set(dfd,dfdOffset)
  out.set(kvd,kvdOffset)
  levels.forEach((level,i) => {
    let at = placement[i].offset
    for (const t of level) { out.set(t.pixels,at); at += t.pixels.length }
  })
  return out
}

/** Header and level data of an uncompressed KTX2, for read-back checks. */
export function readKtx2(bytes: Uint8Array) {
  if (KTX2_ID.some((b,i) => bytes[i] !== b)) throw Error('Not a KTX2 file')
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const u = (i: number) => view.getUint32(12+4*i,true)
  const [vkFormat,, width, height,,, faces, levelCount, supercompression] = Array.from({length: 9}, (_,i) => u(i))
  const levels = Array.from({length: levelCount}, (_,i) => {
    const offset = Number(view.getBigUint64(80+24*i,true)), length = Number(view.getBigUint64(88+24*i,true))
    return bytes.subarray(offset,offset+length)
  })
  return {vkFormat, width, height, faces, supercompression, levels}
}

const xml = (s: string) => s.replace(/[<>&"]/g,c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'})[c]!)
const hex = (v: number) => v.toString(16).padStart(2,'0').toUpperCase()

/**
 * 3MF core package with per-vertex colours (materials extension colour group). Coordinates are written
 * in millimetres; `unitsPerMetre` defaults to 1000 (true scale). Use a smaller scale for printing.
 */
export function threeMF(scene: Production, {millimetresPerMetre = 1000, crc}: {millimetresPerMetre?: number, crc?: (b: Uint8Array) => number} = {}) {
  if (!Number.isFinite(millimetresPerMetre) || millimetresPerMetre <= 0) throw RangeError('Invalid 3MF scale')
  const {positions: p, colors, indices} = scene.mesh, s = millimetresPerMetre
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ',
    'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ',
    'xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">\n',
    `<metadata name="Application">Orbcraft</metadata>\n<metadata name="Description">${xml(scene.source+' terrain, radius '+scene.settings.radiusM+' m')}</metadata>\n`,
    '<resources>\n<m:colorgroup id="1">']
  for (let i = 0; i < colors.length; i += 3) out.push(`<m:color color="#${hex(colors[i])}${hex(colors[i+1])}${hex(colors[i+2])}"/>`)
  out.push('</m:colorgroup>\n<object id="2" type="model"><mesh><vertices>')
  for (let i = 0; i < p.length; i += 3) out.push(`<vertex x="${+(p[i]*s).toPrecision(9)}" y="${+(-p[i+2]*s).toPrecision(9)}" z="${+(p[i+1]*s).toPrecision(9)}"/>`)
  out.push('</vertices><triangles>')
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i+1], c = indices[i+2]
    out.push(`<triangle v1="${a}" v2="${b}" v3="${c}" pid="1" p1="${a}" p2="${b}" p3="${c}"/>`)
  }
  out.push('</triangles></mesh></object>\n</resources>\n<build><item objectid="2"/></build>\n</model>\n')
  const enc = new TextEncoder()
  return zip([
    {name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n')},
    {name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
      '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n')},
    {name: '3D/3dmodel.model', data: enc.encode(out.join(''))},
  ], {crc})
}

/**
 * USDZ (stored ZIP, 64-byte aligned) holding one ASCII USD layer: metres, Y up, vertex colours as
 * `displayColor` (linear), smooth vertex normals. Viewers apply their own lighting.
 */
export function usdz(scene: Production, {crc}: {crc?: (b: Uint8Array) => number} = {}) {
  const {positions: p, normals, colors, indices} = scene.mesh
  const linear = (c: number) => { const v = c/255; return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4 }
  const tuples = (data: ArrayLike<number>, map = (v: number) => v) => {
    const out: string[] = []
    for (let i = 0; i < data.length; i += 3) out.push(`(${+map(data[i]).toPrecision(7)}, ${+map(data[i+1]).toPrecision(7)}, ${+map(data[i+2]).toPrecision(7)})`)
    return out.join(', ')
  }
  const faces = indices.length/3
  const layer = `#usda 1.0
(
    defaultPrim = "Planet"
    metersPerUnit = 1
    upAxis = "Y"
    doc = "Orbcraft ${xml(scene.source)} terrain"
)

def Mesh "Planet"
{
    uniform token subdivisionScheme = "none"
    uniform token orientation = "rightHanded"
    int[] faceVertexCounts = [${new Array(faces).fill(3).join(', ')}]
    int[] faceVertexIndices = [${Array.from(indices).join(', ')}]
    point3f[] points = [${tuples(p)}]
    normal3f[] normals = [${tuples(normals)}] (
        interpolation = "vertex"
    )
    color3f[] primvars:displayColor = [${tuples(colors,linear)}] (
        interpolation = "vertex"
    )
}
`
  return zip([{name: 'planet.usda', data: new TextEncoder().encode(layer)}], {align: 64, crc})
}
