import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync, rmSync, statSync} from 'node:fs'
import {tmpdir, availableParallelism} from 'node:os'
import {join} from 'node:path'
import {prepare} from '../../src/production/scene'
import {renderFrames} from '../../src/production/frames'
import {encodeCpuFrames, mp4Args, x264Args} from '../../src/production/ffmpeg'

const args = process.argv.slice(2)
function number(name: string, fallback: number) {
  const i = args.indexOf('--'+name), value = i < 0 ? fallback : Number(args[i+1])
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid --'+name)
  return value
}
const width = number('width',256), height = number('height',256), frames = number('frames',12)
const fps = number('fps',12), threads = number('threads',Math.max(2,Math.min(4,availableParallelism())))
if (width % 2 || height % 2 || frames/fps < .1 || frames/fps > 300 || threads < 2) throw Error('Use even dimensions, threads >= 2, and duration 0.1–300 seconds')
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg', ffprobe = process.env.FFPROBE ?? 'ffprobe'
const available = spawnSync(ffmpeg,['-version'],{stdio:'ignore'}).status === 0
const probeAvailable = spawnSync(ffprobe,['-version'],{stdio:'ignore'}).status === 0
console.log(JSON.stringify({width,height,frames,fps,pixels:width*height*frames,threads,ffmpeg:available,ffprobe:probeAvailable}))
const dir = mkdtempSync(join(tmpdir(),'orbcraft-video-bench-'))
try {
  for (const camera of ['turntable','path'] as const) {
    const path = camera === 'path' ? [{at:0,longitude:0,latitude:10,fill:.7},{at:1,longitude:120,latitude:30,fill:.8}] : undefined
    const scene = prepare({width,height,segments:64,seed:38,fps,seconds:frames/fps,path})
    let baseline: string[] | undefined
    for (const count of [1,threads]) {
      const hashes: string[] = [], start = performance.now()
      for await (const frame of renderFrames(scene,frames,{threads:count})) {
        if (frame.index === 0 || frame.index === frames-1) hashes.push(createHash('sha256').update(frame.pixels).digest('hex'))
      }
      const renderMs = performance.now()-start
      baseline ??= hashes
      if (baseline.join() !== hashes.join()) throw Error('First or last rendered frame differs between thread counts')
      const result: Record<string, unknown> = {camera,threads:count,renderMs,firstLastHashes:hashes,matchedBaseline:true}
      if (available) {
        const output = join(dir,`${camera}-${count}.mp4`), started = performance.now()
        await encodeCpuFrames(scene,mp4Args(x264Args),output,{threads:count,ffmpeg})
        result.exportMs = performance.now()-started
        result.bytes = statSync(output).size
        if (probeAvailable) {
          const probe = spawnSync(ffprobe,['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate,nb_read_frames','-of','json',output],{encoding:'utf8'})
          if (probe.status !== 0) throw Error('ffprobe failed: '+probe.stderr)
          const stream = JSON.parse(probe.stdout).streams[0]
          result.stream = stream
          if (stream.width !== width || stream.height !== height || Number(stream.nb_read_frames) !== frames || stream.r_frame_rate !== `${fps}/1`) throw Error('Unexpected MP4 stream metadata')
        }
        const decode = spawnSync(ffmpeg,['-v','error','-i',output,'-f','null','-'],{encoding:'utf8'})
        if (decode.status !== 0) throw Error('MP4 decode failed: '+decode.stderr)
        result.decodeVerified = true
      } else result.exportSkipped = 'FFmpeg unavailable'
      console.log(JSON.stringify(result))
    }
  }
} finally { rmSync(dir,{recursive:true,force:true}) }
