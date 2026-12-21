import {expect, test} from 'bun:test'
import {spawn, spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {agentTools} from '../../src/agent/spec'

const root = resolve(import.meta.dir, '../..')
const cli = join(root, 'scripts', 'agent.mjs')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const json = (requests: unknown[]) => requests.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\r\n')

function run(runtime: string, args: string[], input = '', status = 0) {
  const result = spawnSync(runtime, [cli, ...args], {input, encoding: 'utf8', windowsHide: true, timeout: 12_000, maxBuffer: 8_000_000})
  if (result.error) throw result.error
  if (result.status !== status) throw Error(runtime + ' exit ' + result.status + ' ' + result.stderr + result.stdout.slice(0, 500))
  expect(result.stderr).toBe('')
  expect(result.stdout.endsWith('\n')).toBe(true)
  return result.stdout.trim().split('\n').map(line => JSON.parse(line))
}

for (const runtime of ['node', 'bun']) {
  test(runtime + ' responds before stdin closes and accepts the returned revision on a live pipe', async () => {
    const child = spawn(runtime, [cli, 'batch'], {windowsHide: true, timeout: 8_000})
    const exit = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    child.stdout.setEncoding('utf8')
    let buffer = '', count = 0
    try {
      child.stdin.write('{"op":"eval","scene":{"seed":31}}\n')
      for await (const chunk of child.stdout) {
        buffer += chunk
        while (buffer.includes('\n')) {
          const end = buffer.indexOf('\n')
          const reply = JSON.parse(buffer.slice(0, end))
          buffer = buffer.slice(end + 1)
          expect(reply.ok).toBe(true)
          if (++count === 1) {
            expect(reply.rev).toBe(1)
            child.stdin.write(JSON.stringify({op: 'eval', base: reply.rev, patch: {longitude: 75}}) + '\n')
          } else if (count === 2) {
            expect(reply).toMatchObject({rev: 2, summary: {reused: true}})
            child.stdin.write(JSON.stringify({op: 'inspect', base: reply.rev, topic: 'scene'}) + '\n')
          } else {
            expect(reply).toMatchObject({rev: 2, scene: {longitude: 75}})
            child.stdin.end()
          }
        }
      }
      expect(await exit).toBe(0)
      expect(count).toBe(3)
      expect(buffer).toBe('')
    } finally {
      if (child.exitCode === null) child.kill()
      await exit
    }
  }, 12_000)

  test(runtime + ' CLI discovery and eval accept a document from stdin', () => {
    expect(run(runtime, ['spec', 'hex'])).toMatchObject([{kind: 'hex', out: ['svg', 'json', 'csv']}])
    const args = {kind: 'hex', scene: {maxCost: 1}}
    expect(run(runtime, ['eval'], JSON.stringify(args))).toMatchObject([{ok: true, rev: 1, summary: {visited: 7}}])
    expect(run(runtime, ['eval', '-'], JSON.stringify({op: 'eval', ...args}))).toMatchObject([{ok: true, rev: 1}])
    expect(run(runtime, ['eval'], '{', 1)).toMatchObject([{ok: false, rev: 0, code: 'parse_error'}])
    expect(run(runtime, ['eval'], '{"op":"tx"}', 1)).toMatchObject([{ok: false, rev: 0, code: 'invalid_input'}])
  })

  test(runtime + ' batch recovers from errors, preserves UTF-8 across chunks and flushes the final unterminated line', () => {
    const points = Array.from({length: 320}, (_, i) => ({id: '城' + i, at: [i / 10, 1], label: '星球🪐'.repeat(46)}))
    const input = json([
      {op: 'eval', kind: 'map', scene: {points}}, '', '{bad',
      {op: 'eval', patch: {zoom: -2}}, {op: 'eval', base: 0, patch: {zoom: 4}},
      {op: 'inspect', topic: 'scene'}, {op: 'inspect', preview: 'single'},
      {op: 'inspect', at: [0, 0], base: 1},
    ])
    const replies = run(runtime, ['batch', '-'], input, 1)
    expect(replies.map(x => x.rev)).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(replies.slice(1, 4).map(x => x.code)).toEqual(['parse_error', 'invalid_input', 'stale_revision'])
    expect(replies[4].scene.points).toEqual(points)
    expect(replies[5].image.mimeType).toBe('image/svg+xml')
    expect(replies[6].probe.visible).toBe(true)
  })

  test(runtime + ' stdio handles a real MCP conversation with a large image, notifications and protocol errors', () => {
    const rpc = (id: number, method: string, params = {}) => ({jsonrpc: '2.0', id, method, params})
    const call = (id: number, name: string, args: object) => rpc(id, 'tools/call', {name: 'orbcraft_' + name, arguments: args})
    const requests = [
      '{', rpc(1, 'initialize', {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'example', version: '1'}}),
      {jsonrpc: '2.0', method: 'notifications/initialized'}, rpc(2, 'tools/list'),
      call(3, 'eval', {scene: {seed: 31}, preview: 'single'}), call(4, 'tx', {action: 'checkpoint', tag: 'earth'}),
      call(5, 'eval', {patch: {segments: 13}}), call(6, 'inspect', {topic: 'scene'}),
      call(7, 'export', {name: '../x', out: ['png']}), rpc(8, 'ping'),
    ]
    const replies = run(runtime, ['mcp'], json(requests))
    expect(replies.map(x => x.id)).toEqual([null, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(replies[0].error.code).toBe(-32700)
    expect(replies[1].result.serverInfo).toEqual({name: 'orbcraft', version: pkg.version})
    expect(replies[2].result.tools).toEqual(agentTools)
    const [text, preview] = replies[3].result.content
    expect(text.type).toBe('text')
    expect(text.text.length).toBeLessThan(600)
    expect(JSON.parse(text.text)).toMatchObject({ok: true, rev: 1, summary: {valid: true}})
    expect(preview.mimeType).toBe('image/png')
    expect(Buffer.from(preview.data, 'base64').readUInt32BE(16)).toBe(256)
    expect(replies[5].result.isError).toBe(true)
    expect(JSON.parse(replies[6].result.content[0].text)).toMatchObject({rev: 1, scene: {segments: 768,profile:'offline'}})
    expect(replies[7].result.isError).toBe(true)
    expect(replies[8].result).toEqual({})
  })
}

test('discovery in the built package only evaluates the agent shell', () => {
  const rootFile = join(root, 'dist', 'agent.js')
  const queue = [rootFile], visited = new Set<string>()
  while (queue.length) {
    const file = queue.pop()!
    if (visited.has(file)) continue
    visited.add(file)
    const source = readFileSync(file, 'utf8')
    for (const [, spec] of source.matchAll(/(?:^|;)\s*(?:import|export)\s*[^'";()]*?\s*from\s*['"]([^'"]+)['"]/gm)) {
      expect(spec.startsWith('.')).toBe(true)
      const path = resolve(file, '..', spec)
      expect(path.replaceAll('\\', '/')).toMatch(/\/agent\/(cli|session|contracts|spec|formats|presets)\.js$/)
      queue.push(path)
    }
  }
  expect(visited.size).toBeGreaterThan(1)
})
