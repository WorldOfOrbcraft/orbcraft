import {AgentFault, record, type AgentOperation} from './contracts'
import {createOrbcraftAgent, type OrbcraftAgent} from './session'
import {agentSpec, agentTools} from './spec'

async function send(value: unknown) {
  if (value !== undefined && !process.stdout.write(JSON.stringify(value) + '\n')) {
    await new Promise<void>(resume => process.stdout.once('drain', resume))
  }
}

function failure(error: unknown, rev: number) {
  return {ok: false, rev, code: error instanceof AgentFault ? error.code : error instanceof SyntaxError ? 'parse_error' : 'io_error',
    message: (error instanceof Error ? error.message : String(error)).slice(0, 512)}
}

async function* input(file?: string) {
  const stream = !file || file === '-' ? process.stdin : (await import('node:fs')).createReadStream(file)
  stream.setEncoding('utf8')
  for await (const chunk of stream) yield chunk as string
}

// Split only at LF. A partial UTF-8 character and a line spanning multiple reads both survive.
async function* lines(file?: string) {
  let pending = ''
  for await (const chunk of input(file)) {
    const parts = chunk.split('\n')
    parts[0] = pending + parts[0]
    pending = parts.pop()!
    for (const part of parts) if (part.trim()) yield part
  }
  if (pending.trim()) yield pending
}

function dispatch(agent: OrbcraftAgent, text: string, single = false) {
  const request: unknown = JSON.parse(text)
  record(request, 'request')
  const {op = single ? 'eval' : undefined, ...args} = request
  if (single ? op !== 'eval' : typeof op !== 'string')
    throw new AgentFault('invalid_input', single ? 'Use batch for operations other than eval' : 'A batch request needs op')
  return agent.call(op as AgentOperation, args)
}

const usage = 'orbcraft-agent spec [science|media|presets|planet|gas|system|map|hex|modules|run] | eval [file|-] | batch [file|-] | run recipe.json [--name n] [--reuse earlier] | mcp  [--dir output-root] [--font name=path]'

/** CLI transport. One compact JSON value per reply. Batch errors do not discard the session. */
export async function runAgentCli(argv: readonly string[], version = 'dev'): Promise<number> {
  let rev = 0
  try {
    const args = [...argv]
    const command = args.shift() ?? 'spec'
    const flag = args.indexOf('--dir')
    let directory: string | undefined
    if (flag !== -1) {
      directory = args.splice(flag, 2)[1]
      if (!directory || directory.startsWith('--')) throw new AgentFault('invalid_input', usage)
    }
    const take = (name: string) => {
      const at = args.indexOf(name)
      if (at === -1) return undefined
      const value = args.splice(at, 2)[1]
      if (!value || value.startsWith('--')) throw new AgentFault('invalid_input', usage)
      return value
    }
    const fonts: Record<string, string> = {}
    for (let font = take('--font'); font !== undefined; font = take('--font')) {
      const eq = font.indexOf('=')
      if (eq < 1) throw new AgentFault('invalid_input', usage)
      fonts[font.slice(0, eq)] = font.slice(eq + 1)
    }
    const runName = take('--name'), reuse = take('--reuse')
    if ((runName !== undefined || reuse !== undefined) && command !== 'run') throw new AgentFault('invalid_input', usage)
    if (args.length > 1 || args[0]?.startsWith('--')) throw new AgentFault('invalid_input', usage)
    if (command === 'spec' || command === '--help' || command === '-h') {
      await send({...agentSpec(args[0]), ...(args[0] ? {} : {usage})})
      return 0
    }
    const agent = createOrbcraftAgent({directory, fonts})
    if (command === 'run') {
      if (!args[0]) throw new AgentFault('invalid_input', usage)
      let text = ''
      for await (const chunk of input(args[0])) text += chunk
      const recipe: unknown = JSON.parse(text)
      const reply = await agent.call('run', {recipe, ...runName !== undefined && {name: runName}, ...reuse !== undefined && {reuse}})
      await send(reply)
      return reply.ok ? 0 : 1
    }
    if (command === 'eval') {
      let text = ''
      for await (const chunk of input(args[0])) text += chunk
      const reply = await dispatch(agent, text, true)
      await send(reply)
      return reply.ok ? 0 : 1
    }
    if (command === 'batch') {
      let ok = true
      for await (const line of lines(args[0])) {
        const reply = await Promise.resolve().then(() => dispatch(agent, line)).catch(error => failure(error, rev))
        rev = reply.rev
        if (!reply.ok) ok = false
        await send(reply)
      }
      return ok ? 0 : 1
    }
    if (command !== 'mcp' || args.length) throw new AgentFault('invalid_input', usage)
    const {createMcpHandler} = await import('./mcp')
    const handle = createMcpHandler(agent, agentTools, {name: 'orbcraft', version})
    for await (const line of lines()) {
      let request: unknown
      try { request = JSON.parse(line) } catch {
        await send({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}})
        continue
      }
      await send(await handle(request))
    }
    return 0
  } catch (error) {
    if (argv[0] === 'mcp') console.error(failure(error, rev).message)
    else await send(failure(error, rev))
    return 1
  }
}
