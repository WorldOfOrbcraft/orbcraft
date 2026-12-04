import * as THREE from 'three'

type Numeric = Float32Array | Int32Array
interface Node {
  name: string
  children: Node[]
  numbers: Record<string, Numeric>
  strings: Record<string, string>
}

// PDX stores little-endian arrays at unaligned offsets and uses repeated '[' for node depth.
export function parsePdx(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer)
  const decoder = new TextDecoder('windows-1252')
  const string = (start: number, end: number) => decoder.decode(bytes.subarray(start, end)).replace(/\0$/, '')
  if (string(0, 4) !== '@@b@') throw Error('无法识别 PDX 二进制文件')
  const root: Node = {name:'', children:[], numbers:{}, strings:{}}
  const stack = [root]
  let pos = 4
  while (pos < bytes.length) {
    if (bytes[pos] === 91) {
      let depth = 0
      while (bytes[pos] === 91) { depth++; pos++ }
      const end = bytes.indexOf(0, pos)
      if (end < pos || depth > stack.length) throw Error('损坏的 PDX 节点')
      const node: Node = {name:string(pos,end), children:[], numbers:{}, strings:{}}
      stack.length = depth
      stack[depth-1].children.push(node)
      stack.push(node)
      pos = end + 1
      continue
    }
    if (bytes[pos++] !== 33) throw Error('损坏的 PDX 属性')
    const len = bytes[pos++], key = string(pos,pos+len)
    pos += len
    const type = bytes[pos++], count = view.getUint32(pos,true)
    pos += 4
    const node = stack[stack.length-1]
    if (type === 115) {
      for (let i=0; i<count; i++) {
        const size = view.getUint32(pos,true)
        pos += 4
        if (pos+size > bytes.length) throw Error('损坏的 PDX 字符串')
        node.strings[key] = string(pos,pos+size)
        pos += size
      }
    } else {
      if ((type !== 102 && type !== 105) || pos+4*count > bytes.length) throw Error('损坏的 PDX 数组')
      const array = buffer.slice(pos,pos+4*count)
      node.numbers[key] = type === 102 ? new Float32Array(array) : new Int32Array(array)
      pos += 4*count
    }
  }
  return root
}

function skeleton(node: Node) {
  const bones: THREE.Bone[] = [], inverse: THREE.Matrix4[] = [], parents: number[] = []
  for (const b of node.children) {
    const ix = b.numbers.ix[0], t = b.numbers.tx
    const bone = new THREE.Bone()
    bone.name = THREE.PropertyBinding.sanitizeNodeName(b.name)
    bones[ix] = bone
    inverse[ix] = new THREE.Matrix4().fromArray([t[0],t[1],t[2],0,t[3],t[4],t[5],0,t[6],t[7],t[8],0,t[9],t[10],t[11],1])
    parents[ix] = b.numbers.pa?.[0] ?? -1
  }
  bones.forEach((bone,i) => {
    const local = inverse[i].clone().invert(), parent = parents[i]
    if (parent >= 0) {local.premultiply(inverse[parent]); bones[parent].add(bone)}
    local.decompose(bone.position,bone.quaternion,bone.scale)
  })
  return new THREE.Skeleton(bones,inverse)
}

export function pdxModel(buffer: ArrayBuffer, texture: (shape: string, path: string) => THREE.Texture | undefined) {
  const model = new THREE.Group()
  const parsed = parsePdx(buffer)
  for (const shape of parsed.children.find(n=>n.name==='object')?.children ?? []) {
    if ((shape.numbers.lod?.[0] ?? 0) > 0) continue
    const rig = shape.children.find(n=>n.name==='skeleton')
    const skel = rig && skeleton(rig)
    const group = new THREE.Group()
    model.add(group)
    if (skel) for (const b of skel.bones) if (!b.parent) group.add(b)
    for (const mesh of shape.children.filter(n=>n.name==='mesh')) {
      const {p,n,u0,tri} = mesh.numbers
      const mat = mesh.children.find(n=>n.name==='material')?.strings
      if (!p?.length || !tri?.length || /collision/i.test(mat?.shader ?? '')) continue
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position',new THREE.BufferAttribute(p,3))
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(tri),1))
      if (n) geometry.setAttribute('normal',new THREE.BufferAttribute(n,3))
      else geometry.computeVertexNormals()
      if (u0) geometry.setAttribute('uv',new THREE.BufferAttribute(u0,2))
      const overlay = /atmosphere|cloud|shadow|shield/i.test(shape.name + ' ' + mat?.shader)
      const map = texture(shape.name,mat?.diff ?? '')
      const material = new THREE.MeshStandardMaterial({map:map ?? null, side:THREE.DoubleSide,
        transparent:overlay, opacity:overlay ? .22 : 1, depthWrite:!overlay, roughness:.85})
      const skin = mesh.children.find(n=>n.name==='skin')?.numbers
      if (skel && skin?.ix && skin.w) {
        geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(Uint16Array.from(skin.ix,i=>Math.max(0,i)),4))
        geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skin.w,4))
        const part = new THREE.SkinnedMesh(geometry,material)
        part.bind(skel,new THREE.Matrix4())
        group.add(part)
      } else group.add(new THREE.Mesh(geometry,material))
    }
  }
  if (!model.getObjectByProperty('isMesh',true)) {
    model.userData.frameOnly = true
    model.updateMatrixWorld(true)
    const points:THREE.Vector3[] = []
    model.traverse(p=>{if(p instanceof THREE.Bone) points.push(p.getWorldPosition(new THREE.Vector3()))})
    for(const locator of parsed.children.find(n=>n.name==='locator')?.children ?? []) {
      if(locator.numbers.p) points.push(new THREE.Vector3().fromArray(locator.numbers.p))
    }
    if(points.length) {
      const span = new THREE.Box3().setFromPoints(points).getSize(new THREE.Vector3()).length() || 1
      const lines:THREE.Vector3[] = []
      for(const point of points) for(const axis of ['x','y','z'] as const) {
        const offset=new THREE.Vector3()
        offset[axis]=span*.015
        lines.push(point.clone().sub(offset),point.clone().add(offset))
      }
      model.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines),
        new THREE.LineBasicMaterial({color:0x80dbff})))
    }
  }
  return model
}

export function pdxClip(buffer: ArrayBuffer) {
  const tree = parsePdx(buffer)
  const info = tree.children.find(n=>n.name==='info')!
  const samples = tree.children.find(n=>n.name==='samples')?.numbers ?? {}
  const frames = info.numbers.sa[0], fps = Math.abs(info.numbers.fps[0])
  if (!(frames > 0 && fps > 0)) throw Error('无效动画时长')
  const tracks: THREE.KeyframeTrack[] = []
  for (const [key,property] of [['t','position'],['q','quaternion'],['s','scale']]) {
    const active = info.children.filter(b=>b.strings.sa?.includes(key))
    const stride = active.length && samples[key] ? samples[key].length / (frames*active.length) : 0
    if (active.length && ![1,3,4].includes(stride)) throw Error('未知动画采样格式')
    for (const bone of info.children) {
      const index = active.indexOf(bone)
      const num = index < 0 ? 1 : frames
      const size = key === 'q' ? 4 : 3
      const values = new Float32Array(num*size), times = new Float32Array(num)
      for (let f=0; f<num; f++) {
        const raw = index < 0 ? bone.numbers[key] : samples[key]
        if (!raw) continue
        const offset = index < 0 ? 0 : (f*active.length+index)*stride
        for (let c=0;c<size;c++) values[f*size+c] = raw[offset+((index < 0 ? raw.length : stride)===1 ? 0 : c)]
        times[f] = f/fps
      }
      const Track = key === 'q' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack
      tracks.push(new Track(THREE.PropertyBinding.sanitizeNodeName(bone.name)+'.'+property,times,values))
    }
  }
  return new THREE.AnimationClip('PDX',frames/fps,tracks)
}

