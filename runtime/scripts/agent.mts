#!/usr/bin/env node
const agent = await import(new URL('../dist/agent.js', import.meta.url).href)
const args = process.argv.slice(2)
const version = args[0] === 'mcp'
  ? JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package.json', import.meta.url), 'utf8')).version
  : undefined
process.exitCode = await agent.runAgentCli(args, version)
