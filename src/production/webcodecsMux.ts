// Minimal single-track video containers for chunks from a WebCodecs VideoEncoder, written whole in memory:
// MP4 (ISO BMFF, `moov` before `mdat` for progressive playback) for H.264, and WebM (Matroska) for VP9 and AV1, both
// with an index (MP4 sample tables, WebM cues) so that players seek. No dependencies, no streaming.

export interface MuxSample {
  data: Uint8Array
  /** Presentation time in microseconds, as `EncodedVideoChunk.timestamp`. */
  timestamp: number
  key: boolean
}
export interface MuxTrack {
  codec: 'avc' | 'vp9' | 'av1'
  width: number
  height: number
  fps: number
  /** `VideoDecoderConfig.description`: the avcC record for H.264 (required), av1C for AV1 (optional). */
  description?: Uint8Array
}

const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))

class Writer {
  parts: Uint8Array[] = []
  size = 0
  push(bytes: Uint8Array) {this.parts.push(bytes); this.size += bytes.length}
  u8(v: number) {this.push(Uint8Array.of(v))}
  u16(v: number) {this.push(Uint8Array.of(v >>> 8, v))}
  u32(v: number) {this.push(Uint8Array.of(v >>> 24, v >>> 16, v >>> 8, v))}
  zeros(n: number) {this.push(new Uint8Array(n))}
  bytes() {
    const out = new Uint8Array(this.size)
    let o = 0
    for (const p of this.parts) {out.set(p, o); o += p.length}
    return out
  }
}

// ---------------------------------------------------------------- MP4

function box(type: string, ...children: Uint8Array[]) {
  const w = new Writer()
  w.u32(8 + children.reduce((s, c) => s + c.length, 0))
  w.push(ascii(type))
  children.forEach(c => w.push(c))
  return w.bytes()
}
function full(type: string, version: number, flags: number, body: (w: Writer) => void) {
  const w = new Writer()
  w.u32((version << 24) | flags)
  body(w)
  return box(type, w.bytes())
}
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]

/** An MP4 file of H.264 samples in decode order. */
export function muxMp4(track: MuxTrack, samples: readonly MuxSample[]): Uint8Array {
  if (track.codec !== 'avc') throw Error('MP4 output carries H.264 only; use WebM for ' + track.codec)
  if (!track.description) throw Error('H.264 needs its avcC description')
  if (!samples.length) throw Error('No samples')
  const timescale = track.fps * 1000, delta = 1000, n = samples.length, duration = n * delta
  const ms = Math.round(n * 1000 / track.fps)
  // Composition offsets when the encoder reorders frames (B-frames): pts − dts in track ticks, signed (ctts v1).
  const offsets = samples.map((s, i) => Math.round(s.timestamp * track.fps / 1e6) * delta - i * delta)
  const reordered = offsets.some(o => o !== 0)
  const mdatSize = 8 + samples.reduce((s, x) => s + x.data.length, 0)
  const build = (chunkOffset: number) => box('moov',
    full('mvhd', 0, 0, w => {
      w.u32(0); w.u32(0); w.u32(1000); w.u32(ms); w.u32(0x10000); w.u16(0x100); w.zeros(10)
      MATRIX.forEach(v => w.u32(v)); w.zeros(24); w.u32(2)
    }),
    box('trak',
      full('tkhd', 0, 3, w => {
        w.u32(0); w.u32(0); w.u32(1); w.u32(0); w.u32(ms); w.zeros(8); w.u16(0); w.u16(0); w.u16(0); w.u16(0)
        MATRIX.forEach(v => w.u32(v)); w.u32(track.width * 65536); w.u32(track.height * 65536)
      }),
      box('mdia',
        full('mdhd', 0, 0, w => {w.u32(0); w.u32(0); w.u32(timescale); w.u32(duration); w.u16(0x55c4); w.u16(0)}),
        full('hdlr', 0, 0, w => {w.u32(0); w.push(ascii('vide')); w.zeros(12); w.push(ascii('VideoHandler\0'))}),
        box('minf',
          full('vmhd', 0, 1, w => w.zeros(8)),
          box('dinf', full('dref', 0, 0, w => {w.u32(1); w.push(full('url ', 0, 1, () => {}))})),
          box('stbl',
            full('stsd', 0, 0, w => {
              w.u32(1)
              const e = new Writer()
              e.zeros(6); e.u16(1); e.zeros(16); e.u16(track.width); e.u16(track.height)
              e.u32(0x480000); e.u32(0x480000); e.u32(0); e.u16(1); e.zeros(32); e.u16(0x18); e.u16(0xffff)
              e.push(box('avcC', track.description!))
              w.push(box('avc1', e.bytes()))
            }),
            full('stts', 0, 0, w => {w.u32(1); w.u32(n); w.u32(delta)}),
            ...(reordered ? [full('ctts', 1, 0, w => {w.u32(n); offsets.forEach(o => {w.u32(1); w.u32(o)})})] : []),
            full('stss', 0, 0, w => {
              const keys = samples.flatMap((s, i) => s.key ? [i + 1] : [])
              w.u32(keys.length); keys.forEach(k => w.u32(k))
            }),
            full('stsc', 0, 0, w => {w.u32(1); w.u32(1); w.u32(n); w.u32(1)}),
            full('stsz', 0, 0, w => {w.u32(0); w.u32(n); samples.forEach(s => w.u32(s.data.length))}),
            full('stco', 0, 0, w => {w.u32(1); w.u32(chunkOffset)}),
          ),
        ),
      ),
    ),
  )
  const ftyp = box('ftyp', ascii('isom'), Uint8Array.of(0, 0, 2, 0), ascii('isomiso2avc1mp41'))
  const moov = build(ftyp.length + build(0).length + 8)
  if (ftyp.length + moov.length + mdatSize > 0xffffffff) throw RangeError('MP4 output over 4 GiB')
  const w = new Writer()
  w.push(ftyp); w.push(moov); w.u32(mdatSize); w.push(ascii('mdat'))
  samples.forEach(s => w.push(s.data))
  return w.bytes()
}

// ---------------------------------------------------------------- WebM

function vint(n: number) {
  let len = 1
  while (len < 8 && n >= 2 ** (7 * len) - 1) len++
  const out = new Uint8Array(len)
  let v = n
  for (let i = len - 1; i >= 0; i--) {out[i] = v % 256; v = Math.floor(v / 256)}
  out[0] |= 1 << (8 - len)
  return out
}
function id(v: number) {
  const out: number[] = []
  for (let x = v; x > 0; x = Math.floor(x / 256)) out.unshift(x & 255)
  return Uint8Array.from(out)
}
function el(eid: number, ...body: Uint8Array[]) {
  const w = new Writer()
  const len = body.reduce((s, b) => s + b.length, 0)
  w.push(id(eid)); w.push(vint(len)); body.forEach(b => w.push(b))
  return w.bytes()
}
function uint(eid: number, v: number, width = 0) {
  const bytes: number[] = []
  for (let x = v; x > 0; x = Math.floor(x / 256)) bytes.unshift(x & 255)
  while (bytes.length < Math.max(1, width)) bytes.unshift(0)
  return el(eid, Uint8Array.from(bytes))
}
function float(eid: number, v: number) {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setFloat64(0, v)
  return el(eid, b)
}
const str = (eid: number, s: string) => el(eid, ascii(s))

/** A WebM file of VP9 or AV1 samples in presentation order (the encoders WebM carries do not reorder). */
export function muxWebm(track: MuxTrack, samples: readonly MuxSample[]): Uint8Array {
  if (track.codec === 'avc') throw Error('WebM carries VP9 or AV1; use MP4 for H.264')
  if (!samples.length) throw Error('No samples')
  const header = el(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8),
    str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2))
  const ms = (t: number) => Math.round(t / 1000)
  const durationMs = ms(samples.at(-1)!.timestamp) + 1000 / track.fps
  const info = el(0x1549a966, uint(0x2ad7b1, 1000000), str(0x4d80, 'orbcraft'), str(0x5741, 'orbcraft'), float(0x4489, durationMs))
  const tracks = el(0x1654ae6b, el(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0),
    str(0x86, track.codec === 'vp9' ? 'V_VP9' : 'V_AV1'),
    ...(track.description ? [el(0x63a2, track.description)] : []),
    uint(0x23e383, Math.round(1e9 / track.fps)),
    el(0xe0, uint(0xb0, track.width), uint(0xba, track.height))))
  // A cluster opens at every key frame, and before its block timestamps would overflow int16 milliseconds.
  const clusters: {time: number, bytes: Uint8Array}[] = []
  let open: {time: number, blocks: Uint8Array[]} | undefined
  const close = () => {if (open) clusters.push({time: open.time, bytes: el(0x1f43b675, uint(0xe7, open.time), ...open.blocks)})}
  for (const s of samples) {
    const t = ms(s.timestamp)
    if (!open || s.key || t - open.time > 32000) {close(); open = {time: t, blocks: []}}
    const head = new Uint8Array(4)
    head[0] = 0x81
    new DataView(head.buffer).setInt16(1, t - open.time)
    head[3] = s.key ? 0x80 : 0
    open.blocks.push(el(0xa3, head, s.data))
  }
  close()
  // Seek head with fixed-width positions, so its size does not depend on them.
  const seek = (target: number, position: number) => el(0x4dbb, el(0x53ab, id(target)), uint(0x53ac, position, 8))
  const seekHead = (cuesAt: number) => el(0x114d9b74, seek(0x1549a966, 0), seek(0x1654ae6b, 0), seek(0x1c53bb6b, cuesAt))
  const headSize = seekHead(0).length
  const infoAt = headSize, tracksAt = infoAt + info.length
  let at = tracksAt + tracks.length
  const cuePoints: Uint8Array[] = []
  for (const c of clusters) {
    cuePoints.push(el(0xbb, uint(0xb3, c.time), el(0xb7, uint(0xf7, 1), uint(0xf1, at))))
    at += c.bytes.length
  }
  const cues = el(0x1c53bb6b, ...cuePoints)
  const head = el(0x114d9b74, seek(0x1549a966, infoAt), seek(0x1654ae6b, tracksAt), seek(0x1c53bb6b, at))
  if (head.length !== headSize) throw Error('Seek head size changed')
  const segment = el(0x18538067, head, info, tracks, ...clusters.map(c => c.bytes), cues)
  const out = new Uint8Array(header.length + segment.length)
  out.set(header)
  out.set(segment, header.length)
  return out
}
