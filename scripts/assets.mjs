#!/usr/bin/env node
import {cp,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {dependencyRoot} from './dependency-root.mjs'
const cesium = await dependencyRoot('cesium'), destination = pathToFileURL(resolve(process.argv[2] ?? 'public/cesium') + '/')
for(const directory of ['Assets','Widgets','Workers','ThirdParty']){
  const from=new URL(`Build/Cesium/${directory}/`,cesium),to=new URL(`${directory}/`,destination)
  await mkdir(to,{recursive:true});await cp(from,to,{recursive:true})
}
