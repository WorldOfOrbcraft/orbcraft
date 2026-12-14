import {describe, expect, test} from 'bun:test'
import {muxMp4, muxWebm, type MuxSample} from '../../src/production/webcodecsMux.ts'

const samples = (n: number, fps = 30): MuxSample[] => Array.from({length: n}, (_, i) => ({data: Uint8Array.of(i, i, i), timestamp: Math.round(i * 1e6 / fps), key: i % 30 === 0}))
function boxes(b: Uint8Array, start = 0, end = b.length) {
  const v = new DataView(b.buffer, b.byteOffset), out: [string, number, number][] = []
  for (let o = start; o < end;) {
    const size = v.getUint32(o), type = String.fromCharCode(...b.subarray(o + 4, o + 8))
    out.push([type, o, size])
    if (size < 8) throw Error('bad box')
    o += size
  }
  return out
}

describe('MP4', () => {
  test('ftyp, moov before mdat, chunk offset at the first sample', () => {
    const mp4 = muxMp4({codec: 'avc', width: 320, height: 180, fps: 30, description: Uint8Array.of(1, 100, 0, 31, 255)}, samples(61))
    const top = boxes(mp4)
    expect(top.map(b => b[0])).toEqual(['ftyp', 'moov', 'mdat'])
    expect(top.at(-1)![1] + top.at(-1)![2]).toBe(mp4.length)
    const text = new TextDecoder('latin1').decode(mp4)
    for (const t of ['mvhd', 'tkhd', 'mdhd', 'hdlr', 'avc1', 'avcC', 'stts', 'stss', 'stsz', 'stco']) expect(text).toContain(t)
    expect(text).not.toContain('ctts')
    const stco = text.indexOf('stco'), v = new DataView(mp4.buffer)
    expect(v.getUint32(stco + 12)).toBe(top[2][1] + 8)
    expect([...mp4.subarray(top[2][1] + 8, top[2][1] + 11)]).toEqual([0, 0, 0])
    const stss = text.indexOf('stss')
    expect(v.getUint32(stss + 8)).toBe(3)
  })
  test('writes signed composition offsets when frames are reordered', () => {
    const s = samples(4)
    ;[s[1], s[2]] = [s[2], s[1]]
    const text = new TextDecoder('latin1').decode(muxMp4({codec: 'avc', width: 16, height: 16, fps: 30, description: Uint8Array.of(1)}, s))
    expect(text).toContain('ctts')
  })
  test('refuses what it cannot carry', () => {
    expect(() => muxMp4({codec: 'vp9', width: 16, height: 16, fps: 30}, samples(2))).toThrow()
    expect(() => muxMp4({codec: 'avc', width: 16, height: 16, fps: 30}, samples(2))).toThrow()
    expect(() => muxWebm({codec: 'avc', width: 16, height: 16, fps: 30}, samples(2))).toThrow()
  })
})

describe('WebM', () => {
  test('EBML header, a cluster per key frame, cues pointing at clusters', () => {
    const webm = muxWebm({codec: 'vp9', width: 320, height: 180, fps: 30}, samples(95))
    expect([...webm.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
    const text = new TextDecoder('latin1').decode(webm)
    expect(text).toContain('webm')
    expect(text).toContain('V_VP9')
    let clusters = 0
    const at: number[] = []
    for (let i = 0; i + 3 < webm.length; i++) if (webm[i] === 0x1f && webm[i + 1] === 0x43 && webm[i + 2] === 0xb6 && webm[i + 3] === 0x75) {clusters++; at.push(i)}
    expect(clusters).toBe(4)
    // Segment data starts after the Segment ID (4 bytes) and its size; CueClusterPosition is relative to it.
    const find = (bytes: number[], from = 0) => {for (let i = from; i < webm.length; i++) if (bytes.every((b, k) => webm[i + k] === b)) return i; return -1}
    const segment = find([0x18, 0x53, 0x80, 0x67]), sizeLength = Math.clz32(webm[segment + 4]) - 23
    const dataStart = segment + 4 + sizeLength
    const cues = find([0x1c, 0x53, 0xbb, 0x6b], at.at(-1))
    const positions: number[] = []
    for (let i = cues; i + 1 < webm.length; i++) if (webm[i] === 0xf1) {
      const len = webm[i + 1] & 0x7f
      let v = 0
      for (let k = 0; k < len; k++) v = v * 256 + webm[i + 2 + k]
      positions.push(v)
      i += 1 + len
    }
    expect(positions.map(p => p + dataStart)).toEqual(at)
  })
})
