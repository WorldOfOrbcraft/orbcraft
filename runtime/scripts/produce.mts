#!/usr/bin/env node
const cli = await import(new URL('../dist/production-node.js', import.meta.url).href)
try {await cli.main(process.argv.slice(2))}
catch (error) {console.error(error instanceof Error ? error.message : error); process.exitCode = 1}
