// Type test of the /bundler plugins (#84): each goes into `plugins` of Vite 8 (Rolldown), of Rollup 4 (whose plugin
// type Vite 7 extends) and, with --vite7 <folder of vite 7>, of Vite 7 itself, without a cast.
// tests/unit/bundler-types-0160.spec.mjs compiles it with tsc.
import type {Plugin as RollupPlugin} from 'rollup'
import type {Plugin as VitePlugin} from 'vite'
import {copySharedChunks, firstScreenGuard, splitModules} from '../../src/bundler/index'

export const vite: VitePlugin[] = [splitModules(), copySharedChunks(), firstScreenGuard()]
export const rollup: RollupPlugin[] = [splitModules(), copySharedChunks(), firstScreenGuard()]
