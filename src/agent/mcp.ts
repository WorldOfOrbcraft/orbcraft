import {AgentFault, type AgentData, type AgentOperation} from './contracts'

/**
 * MCP 2025-11-25 over stdio, as one pure message handler. The host owns the process IO: it parses each line (a parse failure
 * is its -32700), calls the handler one message at a time and writes a returned value as one line. `undefined` means no reply.
 * Only the verified subset is declared: lifecycle (initialize, notifications/initialized, ping) and `tools` without
 * listChanged or pagination. Arguments are forwarded as is; the backend validates fields and versions.
 */
export const MCP_PROTOCOL_VERSION = '2025-11-25'
const TOOL_PREFIX = 'orbcraft_'
const OPERATIONS: readonly string[] = ['eval', 'inspect', 'tx', 'export', 'run'] satisfies readonly AgentOperation[]
const IMAGE_TYPES: readonly string[] = ['image/png', 'image/svg+xml']

export interface McpAgent { call(op: AgentOperation, args: AgentData): Promise<AgentData> }
export interface McpTool { readonly name: string; readonly description: string; readonly inputSchema: object }
export interface McpServerInfo { readonly name: string; readonly version: string }

const INVALID_REQUEST = -32600, NO_METHOD = -32601, INVALID_PARAMS = -32602, INTERNAL = -32603

type Id = string | number
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isId = (value: unknown): value is Id => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
const failure = (id: Id | null, code: number, message: string) => ({jsonrpc: '2.0', id, error: {code, message}})
const success = (id: Id, result: unknown) => ({jsonrpc: '2.0', id, result})

function toolError(message: string, code = 'internal_error') {
  return {content: [{type: 'text', text: JSON.stringify({ok: false, code, message})}], isError: true}
}

/** Map one agent reply to a tool result. The image leaves the text so base64 appears once, as an image block. */
function toolResult(reply: unknown) {
  if (!isObject(reply)) return toolError('The agent returned a non-object reply', 'invalid_reply')
  const {image, audio, ...rest} = reply
  const content: Record<string, unknown>[] = [{type: 'text', text: JSON.stringify(rest)}]
  if (image !== undefined) {
    if (!isObject(image) || typeof image.data !== 'string' || typeof image.mimeType !== 'string' || !IMAGE_TYPES.includes(image.mimeType))
      return toolError('The agent returned a malformed image', 'invalid_reply')
    content.push({type: 'image', data: image.data, mimeType: image.mimeType})
  }
  if (audio !== undefined) {
    if (!isObject(audio) || typeof audio.data !== 'string' || audio.mimeType !== 'audio/wav')
      return toolError('The agent returned malformed audio', 'invalid_reply')
    content.push({type:'audio', data:audio.data, mimeType:audio.mimeType})
  }
  return reply.ok === true ? {content} : {content, isError: true}
}

function operationOf(name: string): AgentOperation | undefined {
  const op = name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : ''
  return OPERATIONS.includes(op) ? op as AgentOperation : undefined
}

/** `tools` come from the host and must be named orbcraft_<operation>; anything else is a wiring bug and throws at creation. */
export function createMcpHandler(agent: McpAgent, tools: readonly McpTool[], info: McpServerInfo = {name: 'orbcraft', version: 'dev'}) {
  const listing = tools.map(tool => {
    if (!operationOf(tool.name)) throw new TypeError('MCP tool ' + tool.name + ' is not orbcraft_<operation>')
    if (!isObject(tool.inputSchema)) throw new TypeError('MCP tool ' + tool.name + ' needs an object inputSchema')
    return {name: tool.name, description: tool.description, inputSchema: structuredClone(tool.inputSchema)}
  })
  const names = new Set(listing.map(tool => tool.name))
  if (names.size !== listing.length) throw new TypeError('MCP tool names must be unique')
  let initialized = false

  async function callTool(id: Id, params: unknown) {
    if (!isObject(params) || typeof params.name !== 'string') return failure(id, INVALID_PARAMS, 'tools/call needs a tool name')
    if (!names.has(params.name)) return failure(id, INVALID_PARAMS, 'Unknown tool ' + params.name)
    if (params.arguments !== undefined && !isObject(params.arguments)) return failure(id, INVALID_PARAMS, 'Tool arguments must be an object')
    try {
      return success(id, toolResult(await agent.call(operationOf(params.name)!, (params.arguments ?? {}) as AgentData)))
    } catch (error) {
      if (error instanceof AgentFault) return success(id, toolError(error.message, error.code))
      return success(id, toolError(error instanceof Error ? error.message : String(error)))
    }
  }

  async function request(id: Id, method: string, params: unknown) {
    if (method === 'ping') return success(id, {})
    if (method === 'initialize') {
      if (initialized) return failure(id, INVALID_REQUEST, 'Already initialized')
      if (!isObject(params) || typeof params.protocolVersion !== 'string' || !isObject(params.capabilities) || !isObject(params.clientInfo))
        return failure(id, INVALID_PARAMS, 'initialize needs protocolVersion, capabilities and clientInfo')
      initialized = true
      // Only one revision is verified, so an unsupported request is answered with it and the client decides whether to go on.
      return success(id, {protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {tools: {}}, serverInfo: {name: info.name, version: info.version}})
    }
    if (!initialized) return failure(id, INVALID_REQUEST, 'Server not initialized')
    if (method === 'tools/list') {
      if (isObject(params) && params.cursor !== undefined) return failure(id, INVALID_PARAMS, 'Invalid cursor')
      return success(id, {tools: listing})
    }
    if (method === 'tools/call') return callTool(id, params)
    return failure(id, NO_METHOD, 'Method not found: ' + method)
  }

  return async (message: unknown): Promise<unknown> => {
    if (!isObject(message) || message.jsonrpc !== '2.0') return failure(null, INVALID_REQUEST, 'Expected one JSON-RPC 2.0 object')
    const {id, method, params} = message
    // A response to a server request: none are issued, so there is nothing to match and nothing to say.
    if (method === undefined && (message.result !== undefined || message.error !== undefined)) return undefined
    if (typeof method !== 'string') return failure(isId(id) ? id : null, INVALID_REQUEST, 'Missing method')
    if (!('id' in message)) return undefined // notifications (initialized, cancelled, ...) never get a reply
    if (!isId(id)) return failure(null, INVALID_REQUEST, 'Request id must be a string or number')
    try {
      return await request(id, method, params)
    } catch (error) {
      return failure(id, INTERNAL, error instanceof Error ? error.message : 'Internal error')
    }
  }
}
