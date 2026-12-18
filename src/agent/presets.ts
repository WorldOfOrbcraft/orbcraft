import {AgentFault, type AgentData} from './contracts'
import type {PlanetFormat} from './formats'

type Preset = {use: string; scene: AgentData; out: readonly PlanetFormat[]}
const island = {seed: 31, palette: 'archipelago', longitude: 75, latitude: 18, fill: .85}
const wide = {width: 1280, height: 720, seconds: 6, fps: 30, segments: 256}
const presets = {
  orbit: {use: 'Landscape turntable', scene: {...island, ...wide, turns: 1}, out: ['mp4', 'storyboard']},
  portrait: {use: 'Vertical ice world', scene: {...wide, width: 720, height: 1280, palette: 'ice', seed: 42,
    latitude: -25, turns: .5, fill: .95}, out: ['mp4', 'png']},
  flyby: {use: 'Keyframed approach and departure', scene: {...wide, ...island, path: [
    {at: 0, longitude: -52, latitude: -28, fill: .3, easing: 'smooth'},
    {at: .55, longitude: 75, latitude: 18, fill: .99, easing: 'smooth'},
    {at: 1, longitude: 179, latitude: 45, fill: .68},
  ]}, out: ['mp4', 'animated']},
  loop: {use: 'One seamless square rotation', scene: {seed: 57, palette: 'basalt', turns: 1, width: 768,
    height: 768, segments: 192, fps: 24, seconds: 5}, out: ['webm', 'animated']},
  prop: {use: 'Small real-time prop, default 2 m across', scene: {...island, segments: 128, seconds: 4, fps: 24},
    out: ['unity', 'unreal']},
  studio: {use: 'Textured model and editable maps', scene: {...island, width: 1024, height: 1024, segments: 512},
    out: ['pbr', 'albedo', 'normal', 'orm', 'height']},
  print: {use: 'Terrain relief for a slicer, default 100 mm across', scene: {...island, exaggeration: 30,
    segments: 256}, out: ['print']},
} satisfies Record<string, Preset>

export const presetNames = Object.keys(presets)
export function presetGuide() {
  return Object.fromEntries(Object.entries(presets).map(([preset, {use, out}]) =>
    [preset, {use, example: {op: 'eval', preset}, out: [...out]}]))
}
export function presetScene(name: unknown, overrides: AgentData): AgentData {
  if (typeof name !== 'string' || !Object.hasOwn(presets, name))
    throw new AgentFault('invalid_input', 'Choose a planet preset from ' + presetNames.join(', '))
  const defaults: AgentData = structuredClone(presets[name as keyof typeof presets].scene)
  if ('path' in overrides || overrides.camera === 'path') delete defaults.turns
  if ('turns' in overrides || overrides.camera === 'turntable') delete defaults.path
  return {...defaults, ...overrides}
}
