#!/usr/bin/env node
import {cp,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {dependencyRoot} from './dependency-root.mjs'
// --help as every orbcraft command takes it (0.20.0, #176): usage on stdout, exit 0; another flag: usage on stderr, exit 2.
const USAGE = 'Usage: orbcraft-assets [folder]\n  copies Cesium\'s Assets, Widgets, Workers and ThirdParty into folder (default public/cesium)\n  --help  this text'
if (['--help', '-h'].includes(process.argv[2])) {console.log(USAGE); process.exit(0)}
if (process.argv[2]?.startsWith('-') || process.argv.length > 3) {console.error(USAGE); process.exit(2)}
const cesium = await dependencyRoot('cesium'), destination = pathToFileURL(resolve(process.argv[2] ?? 'public/cesium') + '/')
for(const directory of ['Assets','Widgets','Workers','ThirdParty']){
  const from=new URL(`Build/Cesium/${directory}/`,cesium),to=new URL(`${directory}/`,destination)
  await mkdir(to,{recursive:true});await cp(from,to,{recursive:true})
}
