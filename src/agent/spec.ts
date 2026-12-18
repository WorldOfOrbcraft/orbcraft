import {AgentFault, type AgentData} from './contracts'

import {mediaLimits, planetFiles} from './formats'
import {presetGuide, presetNames} from './presets'

const base = {type: 'integer', minimum: 0, description: 'Require this current revision.'}
const output = {
  options: {type: 'object', properties: mediaLimits, additionalProperties: false},
  name: {type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$', description: 'New folder under the host output root.'},
  out: {type: 'array', minItems: 1, uniqueItems: true, items: {type: 'string'}, description: 'Formats from inspect. Requires name.'},
}
const schema = (properties: AgentData, required: string[] = []) => ({type: 'object', properties, required, additionalProperties: false})
const topics = ['spec', 'planet', 'map', 'hex', 'modules', 'presets', 'scene', 'timeline', 'model']
/** Only the four operations below are advertised. Backend fields are queried on demand. */
export const agentTools = [
  {
    name: 'orbcraft_eval',
    description: 'Start with scene or a planet preset and optional scene overrides. Edit with patch. Validate before commit. Optional preview and files in one call. See inspect for examples.',
    inputSchema: schema({
      kind: {enum: ['planet', 'map', 'hex'], description: 'New scene only. Default planet.'},
      preset: {enum: presetNames},
      scene: {type: 'object'}, patch: {type: 'object', description: 'Arrays replace. Null restores a default.'},
      preview: {enum: ['single', 'quad', 'storyboard'], description: 'Return an image. Quad and storyboard are planet only.'}, base, ...output,
    }),
  },
  {
    name: 'orbcraft_inspect',
    description: 'Read summary, exact scene or short reference. Probe [east degrees, north degrees] or a hex [column,row].',
    inputSchema: schema({frame: {type: 'integer', minimum: 0, description: 'Zero-based frame for single preview or timeline.'},
      topic: {enum: topics}, at: {type: 'array', minItems: 2, maxItems: 2, items: {type: 'number'}},
      preview: {enum: ['single', 'quad', 'storyboard'], description: 'Current view without creating a new revision.'}, base}),
  },
  {
    name: 'orbcraft_tx',
    description: 'Save a named checkpoint, restore it or undo the last edit. Files remain on disk.',
    inputSchema: schema({action: {enum: ['checkpoint', 'restore', 'undo']}, tag: {type: 'string', maxLength: 64}, base}, ['action']),
  },
  {
    name: 'orbcraft_export',
    description: 'Write the current checked scene to a new folder. Include all requested formats together.',
    inputSchema: schema({base, ...output}, ['name', 'out']),
  },
]

export function agentSpec(topic = 'spec'): AgentData {
  switch (topic) {
    case 'spec': return {
      protocol: 1, operations: ['eval', 'inspect', 'tx', 'export'], topics: [...topics],
      start: {op: 'eval', scene: {seed: 31, palette: 'ice'}},
      edit: {op: 'eval', base: 1, patch: {longitude: 75}, preview: 'single'},
      probe: {op: 'inspect', at: [75, 18]},
      save: {op: 'export', base: 2, name: 'ice-31', out: ['png', 'glb']},
      help: 'Batch uses op. Omit op in MCP arguments or call(op, args). Inspect presets for video and model examples, or planet, map or hex for fields. Arrays replace. Patch null removes a field.',
    }
    case 'presets': return {presets: presetGuide(), help: 'Override preset fields with scene. Export only with name and out.'}
    case 'planet': return {
      kind: 'planet', units: 'east and north degrees, metres', data: 'illustrative',
      example: {scene: {seed: 31, radiusM: 3200000, palette: 'ice', segments: 64, width: 512, height: 512}},
      fields: {
        surface: 'seed:uint32, radiusM, seaLevelM, exaggeration, segments:even 12..768 (64), palette:archipelago|basalt|ice',
        edits: '[{mode:raise|lower|flatten,longitude,latitude,radiusM,strengthM,targetM?}]',
        view: 'longitude, latitude, fill:0.05..1, background:space|transparent, width and height:even 32..4096 (512)',
        video: 'fps:1..60, seconds:0.1..300, turns or path:[{at,longitude,latitude,fill,easing?}] from 0 to 1. Adding a path replaces turns. Removing it defaults to 1 turn.',
      },
      preview: ['single', 'quad', 'storyboard'], out: Object.keys(planetFiles), options: structuredClone(mediaLimits),
      video: 'MP4 and WebM require local FFmpeg. Inspect timeline, preview a zero-based frame or request storyboard.',
      models: 'animated includes motion, pbr embeds textures and LODs. unity and unreal use diameterM. Raw STL uses metres. Print uses sizeMm.',
    }
    case 'map': return {
      kind: 'map', units: '[east degrees, north degrees]',
      example: {kind: 'map', scene: {projection: 'orthographic', points: [{id: 'a', at: [12, 20], label: 'A'}], lines: [{id: 'r', points: [[12, 20], [30, 5]]}]}},
      projection: ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'],
      view: 'longitude, latitude, zoom:0..14 (omit or patch null for auto fit), width and height:64..4096',
      lines: 'Short great-circle arcs. Add a waypoint for antipodes. GeoJSON samples and splits arcs at seams. Original vertices stay in manifest.scene.',
      limits: '512 points, 256 lines, 20000 line vertices', preview: ['single'], out: ['svg', 'geojson'],
    }
    case 'hex': return {
      kind: 'hex', units: 'integer [column,row], cost on entry',
      example: {kind: 'hex', scene: {start: [0, 0], maxCost: 4, maxVisited: 1000, blocked: [[0, 1]], costs: [[1, 0, 0]]}},
      offset: ['odd-q', 'even-q', 'odd-r', 'even-r'], maxVisited: '1..5000. At the limit unsettled cells have unknown status.',
      fields: 'start:[x,y], blocked:[[x,y]], costs:[[x,y,entryCost]], integers x/y within ±1000000. maxCost and entryCost:0..10000, default entry 1.',
      preview: ['single'], out: ['svg', 'json'],
    }
    case 'modules': return {
      headless: ['planet', 'map', 'hex'],
      libraryOnly: {
        geometry: ['./geometry/simplify', './content/frames', './content/hex'], data: ['./data', './terrain/shade'],
        science: ['./physics', './simulation/solvers'], assets: ['./production/node', './production/formats'],
        interactive: ['./react', './three', './gpu', './editor'],
      },
    }
    case 'scene': case 'timeline': case 'model':
      throw new AgentFault('no_scene', 'Use inspect with topic ' + topic + ' in an active session.')
    default: throw new AgentFault('invalid_input', 'Unknown topic. Choose ' + topics.join(', '))
  }
}
