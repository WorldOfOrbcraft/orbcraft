import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createHash} from 'node:crypto'

const locate = (name: string) => {
  const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], {encoding:'utf8'})
  return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined
}
const node = locate('node'), ffmpeg = locate('ffmpeg'), ffprobe = locate('ffprobe')
const script = resolve('scripts/agent.mjs')
const scene = {seed:31, segments:16, width:64, height:64, fps:4, seconds:0.5}
const run = (command: string, input: string, directory: string, env = process.env) => {
  if (!node) throw Error('node executable not found')
  return spawnSync(node, [script, command, '-', '--dir', directory], {input, encoding:'utf8', env, timeout:30000, windowsHide:true})
}

test.skipIf(!ffmpeg || !ffprobe)('built agent exports a short MP4 with a verifiable manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-video-'))
  try {
    const result = run('eval', JSON.stringify({scene, name:'clip', out:['mp4']}), root)
    expect(result.status).toBe(0)
    const reply = JSON.parse(result.stdout)
    expect(reply.ok).toBe(true)
    const folder = join(root, 'clip'), video = join(folder, 'planet.mp4')
    const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
    const entry = manifest.files[0], bytes = await readFile(video)
    expect(entry).toMatchObject({format:'mp4', file:'planet.mp4', frames:2, fps:4, bytes:bytes.length})
    expect(entry.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    const probe = spawnSync(ffprobe!, ['-v','error','-count_frames','-select_streams','v:0',
      '-show_entries','stream=width,height,nb_read_frames','-of','json',video], {encoding:'utf8', timeout:10000})
    expect(probe.status).toBe(0)
    expect(JSON.parse(probe.stdout).streams[0]).toMatchObject({width:64, height:64, nb_read_frames:'2'})
  } finally {await rm(root, {recursive:true, force:true})}
})

test('missing ffmpeg rolls back the entire export and batch retains the old scene', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-no-video-'))
  try {
    const missing = join(root, 'empty-path')
    const env = {...process.env, PATH:missing, Path:missing}
    const requests = [
      {op:'eval', scene},
      {op:'eval', patch:{longitude:75}, name:'failed', out:['png','mp4']},
      {op:'inspect', topic:'scene'},
    ]
    const result = run('batch', requests.map(x => JSON.stringify(x)).join('\n') + '\n', root, env)
    if (result.stdout.trim().split('\n').length !== 3) throw Error(`stdout: ${result.stdout} stderr: ${result.stderr}`)
    expect(result.status).toBe(1)
    const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line))
    expect(replies).toHaveLength(3)
    expect(replies[0]).toMatchObject({ok:true, rev:1})
    expect(replies[1]).toMatchObject({ok:false, rev:1})
    expect(replies[1].code).toBe('encoder_unavailable')
    expect(replies[2]).toMatchObject({ok:true, rev:1, kind:'planet'})
    expect(replies[2].scene.longitude).not.toBe(75)
    expect(await readdir(root)).toEqual([])
  } finally {await rm(root, {recursive:true, force:true})}
})
