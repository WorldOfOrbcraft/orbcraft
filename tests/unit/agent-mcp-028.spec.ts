import {expect, test} from 'bun:test'
import {AgentFault, type AgentData, type AgentOperation} from '../../src/agent/contracts'
import {createMcpHandler, MCP_PROTOCOL_VERSION} from '../../src/agent/mcp'

const schema = {type: 'object', additionalProperties: true}
const tools = ['eval', 'inspect', 'tx', 'export'].map(op => ({name: 'orbcraft_' + op, description: op + ' tool', inputSchema: schema}))
const BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='
const init = {jsonrpc: '2.0', id: 0, method: 'initialize', params: {protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: {name: 't', version: '1'}}}

function make(reply: (op: AgentOperation, args: AgentData) => unknown = () => ({ok: true, rev: 1})) {
  const calls: {op: AgentOperation; args: AgentData}[] = []
  const handler = createMcpHandler({
    async call(op, args) { calls.push({op, args}); return await reply(op, args) as AgentData },
  }, tools)
  return {handler, calls}
}
async function ready(reply?: Parameters<typeof make>[0]) {
  const made = make(reply)
  await made.handler(init)
  await made.handler({jsonrpc: '2.0', method: 'notifications/initialized'})
  return made
}
const call = (handler: ReturnType<typeof make>['handler'], name: string, args?: unknown, id: number | string = 7) =>
  handler({jsonrpc: '2.0', id, method: 'tools/call', params: {name, arguments: args}}) as Promise<any>

test('WAV preview is a single audio block and stays out of JSON text', async () => {
  const {handler} = await ready(() => ({ok:true, rev:1, audio:{mimeType:'audio/wav', data:'UklGRg=='}}))
  const reply = await call(handler, 'orbcraft_inspect', {audio:true})
  expect(reply.result.content).toEqual([{type:'text',text:JSON.stringify({ok:true,rev:1})},
    {type:'audio',mimeType:'audio/wav',data:'UklGRg=='}])
})

test('initialize declares only the verified tools subset and initialized gets no reply', async () => {
  const {handler} = make()
  const reply = await handler(init) as any
  expect(reply).toEqual({jsonrpc: '2.0', id: 0, result: {
    protocolVersion: '2025-11-25', capabilities: {tools: {}}, serverInfo: {name: 'orbcraft', version: expect.any(String)},
  }})
  expect(await handler({jsonrpc: '2.0', method: 'notifications/initialized'})).toBeUndefined()
  expect((await handler({...init, id: 1}) as any).error.code).toBe(-32600)
})

test('an unsupported client version is answered with the verified revision', async () => {
  const {handler} = make()
  const reply = await handler({...init, params: {...init.params, protocolVersion: '1999-01-01'}}) as any
  expect(reply.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION)
})

test('initialize validates its params', async () => {
  const {handler} = make()
  for (const params of [undefined, {}, {protocolVersion: 3, capabilities: {}, clientInfo: {}}, {protocolVersion: 'x', capabilities: {}}])
    expect((await handler({jsonrpc: '2.0', id: 1, method: 'initialize', params}) as any).error.code).toBe(-32602)
  expect((await handler(init) as any).result).toBeDefined() // failed attempts do not initialize
})

test('ping works at any time and requests before initialize are refused', async () => {
  const {handler, calls} = make()
  expect(await handler({jsonrpc: '2.0', id: 'p', method: 'ping'})).toEqual({jsonrpc: '2.0', id: 'p', result: {}})
  expect((await handler({jsonrpc: '2.0', id: 1, method: 'tools/list'}) as any).error.code).toBe(-32600)
  expect((await call(handler, 'orbcraft_eval', {})).error.code).toBe(-32600)
  expect(calls).toHaveLength(0)
})

test('tools/list returns the host tools without a cursor and rejects one', async () => {
  const {handler} = await ready()
  const reply = await handler({jsonrpc: '2.0', id: 2, method: 'tools/list'}) as any
  expect(reply.result.tools.map((tool: any) => tool.name)).toEqual(['orbcraft_eval', 'orbcraft_inspect', 'orbcraft_tx', 'orbcraft_export'])
  expect(reply.result.tools[0]).toEqual({name: 'orbcraft_eval', description: 'eval tool', inputSchema: schema})
  expect(reply.result.nextCursor).toBeUndefined()
  expect((await handler({jsonrpc: '2.0', id: 3, method: 'tools/list', params: {cursor: 'x'}}) as any).error.code).toBe(-32602)
})

test('tools/call strips the prefix, forwards arguments and keeps the id', async () => {
  const {handler, calls} = await ready((_op, args) => ({ok: true, rev: 2, changed: Object.keys(args)}))
  const reply = await call(handler, 'orbcraft_eval', {base: 1, patch: {longitude: 75}}, 'abc')
  expect(calls).toEqual([{op: 'eval', args: {base: 1, patch: {longitude: 75}}}])
  expect(reply.id).toBe('abc')
  expect(reply.result.isError).toBeUndefined()
  expect(reply.result.content).toEqual([{type: 'text', text: '{"ok":true,"rev":2,"changed":["base","patch"]}'}])
  await call(handler, 'orbcraft_tx')
  expect(calls[1]).toEqual({op: 'tx', args: {}})
})

test('an image becomes its own block and never repeats in the text', async () => {
  const {handler} = await ready(() => ({ok: true, rev: 3, image: {data: BASE64, mimeType: 'image/png'}, checks: {tris: 4}}))
  const {content, isError} = (await call(handler, 'orbcraft_eval', {})).result
  expect(isError).toBeUndefined()
  expect(content).toEqual([
    {type: 'text', text: '{"ok":true,"rev":3,"checks":{"tris":4}}'},
    {type: 'image', data: BASE64, mimeType: 'image/png'},
  ])
  expect(content[0].text).not.toContain(BASE64)
  const svg = await ready(() => ({ok: true, rev: 1, image: {data: 'PHN2Zy8+', mimeType: 'image/svg+xml'}}))
  expect((await call(svg.handler, 'orbcraft_inspect', {})).result.content[1].mimeType).toBe('image/svg+xml')
})

test('ok:false and a missing ok are tool errors, not protocol errors', async () => {
  const failed = await ready(() => ({ok: false, rev: 4, code: 'stale_base', message: 'base 1 is stale'}))
  const reply = await call(failed.handler, 'orbcraft_eval', {base: 1})
  expect(reply.error).toBeUndefined()
  expect(reply.result.isError).toBe(true)
  expect(JSON.parse(reply.result.content[0].text)).toEqual({ok: false, rev: 4, code: 'stale_base', message: 'base 1 is stale'})
  const silent = await ready(() => ({rev: 1}))
  expect((await call(silent.handler, 'orbcraft_eval', {})).result.isError).toBe(true)
})

test('agent exceptions become tool errors and keep the session alive', async () => {
  let n = 0
  const {handler} = await ready(() => {
    if (n++ === 0) throw new AgentFault('invalid_input', 'Unknown scene field bogus')
    if (n === 2) throw new Error('boom')
    return {ok: true, rev: 5}
  })
  const first = (await call(handler, 'orbcraft_eval', {scene: {bogus: 1}})).result
  expect(first.isError).toBe(true)
  expect(JSON.parse(first.content[0].text)).toEqual({ok: false, code: 'invalid_input', message: 'Unknown scene field bogus'})
  const second = (await call(handler, 'orbcraft_eval', {})).result
  expect(JSON.parse(second.content[0].text)).toEqual({ok: false, code: 'internal_error', message: 'boom'})
  expect((await call(handler, 'orbcraft_eval', {})).result.isError).toBeUndefined()
})

test('a malformed agent reply is a tool error and leaks nothing', async () => {
  for (const reply of [null, 'text', [1], {ok: true, rev: 1, image: {data: BASE64, mimeType: 'image/gif'}}, {ok: true, rev: 1, image: 'x'}]) {
    const {handler} = await ready(() => reply)
    const result = (await call(handler, 'orbcraft_eval', {})).result
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text).code).toBe('invalid_reply')
    expect(result.content[0].text).not.toContain(BASE64)
  }
})

test('tool call parameter problems are -32602 and never reach the agent', async () => {
  const {handler, calls} = await ready()
  for (const params of [undefined, {}, {name: 4}, {name: 'orbcraft_nope'}, {name: 'eval'}, {name: 'orbcraft_eval', arguments: [1]}, {name: 'orbcraft_eval', arguments: 'x'}]) {
    const reply = await handler({jsonrpc: '2.0', id: 9, method: 'tools/call', params}) as any
    expect(reply.error.code).toBe(-32602)
    expect(reply.id).toBe(9)
  }
  expect(calls).toHaveLength(0)
})

test('notifications and stray responses never reply, even for unknown methods', async () => {
  const {handler} = await ready()
  for (const message of [
    {jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: 1}},
    {jsonrpc: '2.0', method: 'notifications/unknown'},
    {jsonrpc: '2.0', method: 'tools/call', params: {name: 'orbcraft_eval'}},
    {jsonrpc: '2.0', id: 1, result: {}},
    {jsonrpc: '2.0', id: 1, error: {code: -1, message: 'x'}},
  ]) expect(await handler(message)).toBeUndefined()
})

test('JSON-RPC errors: unknown method, invalid request shapes', async () => {
  const {handler} = await ready()
  expect(await handler({jsonrpc: '2.0', id: 5, method: 'resources/list'})).toEqual({
    jsonrpc: '2.0', id: 5, error: {code: -32601, message: 'Method not found: resources/list'},
  })
  for (const bad of [null, 7, 'x', [], [{jsonrpc: '2.0', id: 1, method: 'ping'}], {}, {id: 1, method: 'ping'}, {jsonrpc: '1.0', id: 1, method: 'ping'}]) {
    const reply = await handler(bad) as any
    expect(reply.error.code).toBe(-32600)
    expect(reply.id).toBeNull()
  }
  const noMethod = await handler({jsonrpc: '2.0', id: 3}) as any
  expect([noMethod.id, noMethod.error.code]).toEqual([3, -32600])
  for (const id of [null, true, {}, NaN]) {
    const reply = await handler({jsonrpc: '2.0', id, method: 'ping'}) as any
    expect([reply.id, reply.error.code]).toEqual([null, -32600])
  }
})

test('the handler tolerates a changing session and wiring mistakes fail at creation', async () => {
  const agent = {async call() { return {ok: true, rev: 1} as AgentData }}
  expect(() => createMcpHandler(agent, [{name: 'eval', description: '', inputSchema: schema}])).toThrow(TypeError)
  expect(() => createMcpHandler(agent, [{name: 'orbcraft_render', description: '', inputSchema: schema}])).toThrow(TypeError)
  expect(() => createMcpHandler(agent, [tools[0]!, tools[0]!])).toThrow(TypeError)
  const mutable = {type: 'object'}
  const handler = createMcpHandler(agent, [{name: 'orbcraft_eval', description: 'e', inputSchema: mutable}])
  await handler(init)
  mutable.type = 'changed'
  expect(((await handler({jsonrpc: '2.0', id: 1, method: 'tools/list'}) as any).result.tools[0].inputSchema)).toEqual({type: 'object'})
})
