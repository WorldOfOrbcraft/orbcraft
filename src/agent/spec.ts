import {AgentFault, type AgentData} from './contracts'

import {mediaCatalog, mediaLimits, planetFiles, gasFiles, systemFiles, mapFiles, hexFiles} from './formats'
import {presetGuide, presetNames} from './presets'

const base = {type: 'integer', minimum: 0, description: 'Require this current revision.'}
const output = {
  options: {type: 'object', properties: mediaLimits, additionalProperties: false},
  name: {type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$', description: 'New folder under the host output root.'},
  out: {type: 'array', minItems: 1, uniqueItems: true, items: {type: 'string'}, description: 'Formats from inspect. Requires name.'},
}
// The run recipe guide is spelled out here so discovery never loads the production modules; a unit test keeps the
// formats and option names equal to `runFormats` and `runOptions` in src/production/runRecipe.ts.
const page = ['paper', 'widthMm', 'heightMm', 'landscape', 'projection', 'longitude', 'latitude', 'zoom']
const raster = [...page, 'relief', 'reliefExaggeration', 'colour', 'dpi', 'bleedMm', 'margin', 'background']
const vector = [...page, 'colour', 'marginMm', 'reliefDpi', 'graticule', 'coastline', 'fontSize', 'title']
const runGuide = {
  format: 'orbcraft-run/1',
  example: {format: 'orbcraft-run/1', name: 'atlas', scene: {seed: 31, segments: 128},
    variants: [{id: 'ice', patch: {palette: 'ice'}}, {id: 'basalt', patch: {palette: 'basalt'}}],
    map: {title: 'Atlas', points: [{id: 'a', at: [20, 10], label: 'Port'}]},
    outputs: [{format: 'png'}, {format: 'poster', paper: 'a3', dpi: 150}, {format: 'map-pdf', paper: 'a4'}, {format: 'gltf', mode: 'texture'}]},
  formats: {png: [], gif: [], apng: [], frames: ['ffmpeg', 'container', 'threads'], mp4: ['threads', 'encoder'], webm: ['threads'], poster: raster,
    tiles: [...raster, 'tile', 'overlap'], 'map-svg': vector, 'map-pdf': [...vector, 'font', 'halos'], gltf: ['mode'], glb: [],
    snapshot: ['unitM', 'origin', 'up', 'detail']},
  reuse: 'run with reuse:<earlier run name> copies every output, frame and tile whose input hash is unchanged after checking its SHA-256',
  hashes: 'run.json lists recipeHash, each output input hash and SHA-256, and outputHash over all files: equal recipes give equal outputHash',
}
const schema = (properties: AgentData, required: string[] = []) => ({type: 'object', properties, required, additionalProperties: false})
const distance = {type:'number', minimum:1e-6, maximum:1e18}
const component = {type:'number', minimum:-1e18, maximum:1e18}
function trajectoryFields(collision:boolean) {
  return {
    bodies:{type:'array', minItems:1, maxItems:64, items:schema({
      name:{type:'string', minLength:1, maxLength:96}, color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},
      massKg:{type:'number',...(collision ? {exclusiveMinimum:0} : {minimum:0}),maximum:1e40}, radius:distance,
      x:component,y:component,z:component,vx:component,vy:component,vz:component,
    }, ['name','color','massKg','radius'])},
    durationS:{type:'number',exclusiveMinimum:0,maximum:1e15},
    stepsPerSample:{type:'integer',minimum:4,maximum:64,description:'Minimum 16 offline or 4 realtime. Inherited on continuation.'},
    samples:{type:'integer',minimum:2,maximum:256},span:distance,profile:{enum:['offline','realtime']},
  }
}
const sample = {type:'integer',minimum:0,maximum:255,description:'Zero-based index in a collision recording.'}
const shatter = {
  fragments:{enum:['passive','keep'],description:'Use keep for secondary contacts.'},
  splitSpeedMps:{type:'number',minimum:0,maximum:1e18},
  minFragmentMassKg:{type:'number',minimum:0,maximum:1e40,description:'Omit to use lineage floors.'},
  maxFragments:{type:'integer',minimum:2,maximum:16},
}
const positive = {type:'number',exclusiveMinimum:0}
const nonnegative = {type:'number',minimum:0}
const profile = {enum:['offline','realtime']}
const fraction = {...nonnegative,maximum:1}
export const materialFields = {
  density:positive,bulkModulus:positive,shearModulus:positive,cohesion:nonnegative,
  frictionCoefficient:nonnegative,strengthLimit:nonnegative,heatCapacity:positive,
  referenceTemperature:positive,meltTemperature:positive,thermalExponent:positive,
  taylorQuinney:fraction,hardeningModulus:nonnegative,
}
const scienceInputs = {
  tetra:{oneOf:[
    {...schema({profile,loading:{enum:['tension','compression']},speedMs:{...nonnegative,maximum:60},
      from:{type:'string',pattern:'^collision-[0-9]+$'},event:{type:'integer',minimum:0,maximum:511},
      durationS:{type:'number',minimum:1e-7,maximum:2e-4},releaseFaces:{enum:[true,false,'dynamic']},
      restitution:fraction,friction:fraction,scope:{enum:['paired','all']},sweep:{type:'boolean'},
      maxStepS:{type:'number',minimum:1e-8,maximum:2e-6},geometry:{type:'boolean'},fragments:{type:'boolean'}}),
      allOf:[{if:{anyOf:[{required:['from']},{required:['event']}]},
        then:{required:['from','event'],not:{anyOf:[{required:['loading']},{required:['speedMs']}]}}},
        {if:{required:['sweep'],properties:{sweep:{const:true}}},then:{required:['scope'],properties:{scope:{const:'all'}}}},
        {if:{not:{required:['profile'],properties:{profile:{const:'realtime'}}}},then:{properties:{maxStepS:{maximum:5e-7}}}},
        {if:{anyOf:['restitution','friction','scope','sweep'].map(key=>({required:[key]}))},then:{required:['releaseFaces'],properties:{releaseFaces:{const:'dynamic'}}}}]},
    schema({from:{type:'string',pattern:'^tetra-[0-9]+$'},durationS:{type:'number',minimum:1e-7,maximum:2e-4},
      geometry:{type:'boolean'},fragments:{type:'boolean'}},['from'])]},
  hydro:{oneOf:[
    schema({profile,from:{type:'string',pattern:'^collision-[0-9]+$'},event:{type:'integer',minimum:0,maximum:511},
      durationS:positive,maxStepS:positive,resolution:{type:'integer',minimum:3,maximum:9},hM:positive,
      energyJkg:positive,gamma:{type:'number',exclusiveMinimum:1},viscosity:nonnegative,
      selfGravity:{type:'boolean'},particles:{type:'boolean'}},['from','event','durationS','energyJkg']),
    schema({from:{type:'string',pattern:'^hydro-[0-9]+$'},durationS:positive,maxStepS:positive,particles:{type:'boolean'}},
      ['from','durationS'])]},
  plastic:schema({profile,material:schema(materialFields,['density','bulkModulus','shearModulus','cohesion']),
    segments:{type:'array',minItems:1,maxItems:64,items:schema({durationS:positive,
      gradient:{type:'array',minItems:9,maxItems:9,items:{type:'number'},description:'Row-major velocity gradient in 1/s.'}},
      ['durationS','gradient'])}},['material','segments']),
  shock:schema({profile,benchmark:{enum:['sod','lax','two-rarefaction','blast-left','blast-right','shock-collision',
    'stationary-contact','vacuum-generation','stationary-shock','wall-reflection']},
    cells:{type:'integer',minimum:16,maximum:512},fields:{type:'boolean'}},['benchmark']),
  voxel:schema({profile,from:{type:'string'},event:{type:'integer',minimum:0,maximum:511},
    splitSpeedMps:positive,strengthA:positive,strengthB:positive,resolution:{type:'integer',minimum:3,maximum:25},
    maxFragments:{type:'integer',minimum:2,maximum:64},ejectaShare:fraction},['from','event','splitSpeedMps']),
  binary:schema({m1Kg:{type:'number',exclusiveMinimum:0},m2Kg:{type:'number',exclusiveMinimum:0},
    semiMajorAxisM:{type:'number',exclusiveMinimum:0},eccentricity:{type:'number',minimum:0,exclusiveMaximum:1}},
    ['m1Kg','m2Kg','semiMajorAxisM','eccentricity']),
  star:schema({K:{type:'number',exclusiveMinimum:0},gamma:{type:'number',exclusiveMinimum:1},
    centralPressurePa:{type:'number',exclusiveMinimum:0}},['K','gamma','centralPressurePa']),
  relativity:schema({
    massKg:{type:'number',exclusiveMinimum:0},spin:{type:'number',minimum:0,maximum:1},
    shadow:schema({alpha:{type:'number'},inclinationRad:{type:'number',minimum:0,maximum:Math.PI}},['alpha','inclinationRad']),
    radiusM:{type:'number',exclusiveMinimum:0,description:'Static observer radius in metres, spin=0 only'},
    impact:{type:'number',minimum:0,description:'Impact magnitude in GM/c², spin=0 only'},
    profile:{enum:['offline','realtime']},
    trajectory:schema({kind:{enum:['particle','photon']},radius:{type:'number',exclusiveMinimum:2},
      radialRate:{type:'number'},angularMomentum:{type:'number'},interval:{type:'number',minimum:0},
      outerRadius:{type:'number',exclusiveMinimum:2}},['kind','radius','radialRate','angularMomentum','interval'])
  },['massKg']),
  orbit:{type:'object',additionalProperties:false,required:['phase','eccentricity'],properties:{
    phase:{type:'number',description:'Mean anomaly, radians'},eccentricity:{type:'number',minimum:0,exclusiveMaximum:1},profile:{enum:['offline','realtime']}}},
  climate:{type:'object',additionalProperties:false,description:'Illustrative climate experiment. Defaults to offline.',
    if:{required:['from']},then:{not:{anyOf:[{required:['retain']},{required:['scenario']},{required:['profile']}]}},properties:{
    retain:{type:'boolean',description:'Return a continuation ref for this initial run.'},
    from:{type:'string',description:'Continue climate.ref with durationS, segments and image only.'},
    scenario:{enum:['earth','titan','airless','cryogenian','huronian','lava','gas','ice','star']},
    profile:{enum:['offline','realtime']},durationS:{type:'number',exclusiveMinimum:0,maximum:86400},segments:{type:'integer',minimum:1,maximum:24,description:'Consecutive intervals. Total duration at most 86400 s.'},image:{type:'boolean'}}},
  gravity: {...schema({...trajectoryFields(false),from:{type:'string'},finalBodies:{type:'boolean'}}, ['durationS']),
    if:{not:{anyOf:[{required:['from']},{required:['profile'],properties:{profile:{const:'realtime'}}}]}},
    then:{properties:{stepsPerSample:{minimum:16}}},
    oneOf:[{required:['bodies','samples','span'],not:{required:['from']}},
      {required:['from'],not:{anyOf:[{required:['bodies']},{required:['profile']}]}}]},
  collision:{...schema({...trajectoryFields(true),mode:{enum:['bounce','merge','shatter']},...shatter,
    snapshots:{type:'boolean'},from:{type:'string'},sample},[]),
    if:{not:{required:['profile'],properties:{profile:{const:'realtime'}}}},
    then:{properties:{stepsPerSample:{minimum:16}}},
    oneOf:[{required:['from','sample'],maxProperties:2},
      {required:['bodies','durationS','samples','span'],not:{anyOf:[{required:['from']},{required:['sample']}]},
        if:{anyOf:Object.keys(shatter).map(key=>({required:[key]}))},
        then:{required:['mode'],properties:{mode:{const:'shatter'}}}}]},
}
export type ScienceModel = keyof typeof scienceInputs
export const scienceModels = Object.keys(scienceInputs) as ScienceModel[]
const topics = ['spec', 'science', 'media', 'planet', 'map', 'hex', 'system', 'gas', 'modules', 'presets', 'run', 'scene', 'timeline', 'model']
/** Only the five operations below are advertised. Backend fields are queried on demand. */
export const agentTools = [
  {
    name: 'orbcraft_eval',
    description: 'Start with scene, from a simulation reference, or a planet preset and optional scene overrides. Edit with patch. Validate before commit. Optional preview and files in one call. See inspect for examples.',
    inputSchema: schema({
      kind: {enum: ['planet', 'map', 'hex', 'system', 'gas'], description: 'New scene only. Default planet.'},
      preset: {enum: presetNames},
      from: {type:'string',description:'Use gravity.ref, collision.ref or a frozen voxel.ref in this session as a new system scene.'},
      sample:{oneOf:[sample,{const:'all'}],description:'Freeze one collision snapshot or replay all recorded samples.'},
      scene: {type: 'object'}, patch: {type: 'object', description: 'Arrays replace. Null restores a default.'},
      preview: {enum: ['single', 'quad', 'storyboard'], description: 'Return an image. Quad supports planet and gas. Storyboard supports planet, gas and system.'}, base, ...output,
    }),
  },
  {
    name: 'orbcraft_inspect',
    description: 'Read a scene or solve one scientific model without editing. See topic science for inputs. Probe [east degrees, north degrees], a system [x,y] in metres at time zero, or a hex [column,row].',
    inputSchema: schema({
      ...scienceInputs,
      compact: {type:'boolean', description:'Gravity or collision. Omit track arrays and pass the returned ref to eval.from in this session.'},
      frame: {type: 'integer', minimum: 0, description: 'Zero-based frame for single preview, timeline or gas probe.'},
      codecs: {const:true,description:'Probe actual FFmpeg encoders on a small frame, without a scene.'},
      audio: {const:true,description:'Preview up to 3 seconds of system sonification as stereo WAV.'},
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
  {
    name: 'orbcraft_run',
    description: 'Run an orbcraft-run/1 recipe: variants or a sweep, each to png, gif, apng, frames, mp4, webm, poster, tiles, map-svg, map-pdf, gltf, glb or snapshot. Reuses unchanged outputs of the last run. Inspect topic run for the format.',
    inputSchema: schema({recipe: {type: 'object', description: 'format orbcraft-run/1, outputs, optional scene (default the current planet), variants or sweep, map, snapshot.'},
      name: {type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$', description: 'New folder under the host output root. Default recipe.name.'},
      reuse: {type: ['string', 'boolean'], description: 'Earlier run to copy unchanged outputs from. Default the last run of this session; false disables.'}, base}, ['recipe']),
  },
]

export function agentSpec(topic = 'spec'): AgentData {
  switch (topic) {
    case 'spec': return {
      protocol: 1, operations: agentTools.map(tool => tool.name.slice('orbcraft_'.length)), topics: [...topics],
      intent: {inspect:'Discover, solve or preview', eval:'Create or edit one scene', tx:'Checkpoint or revert',
        export:'Write current scene', run:'Produce recipe variants'},
      start: {op: 'eval', scene: {seed: 31, palette: 'ice'}},
      edit: {op: 'eval', base: 1, patch: {longitude: 75}, preview: 'single'},
      climate:{op:'inspect',climate:{scenario:'titan',durationS:3600,profile:'offline'}},
      orbit:{op:'inspect',orbit:{phase:1,eccentricity:.95,profile:'offline'}},
      probe: {op: 'inspect', at: [75, 18]},
      save: {op: 'export', base: 2, name: 'ice-31', out: ['png', 'glb']},
      batch: {op: 'run', name: 'set-1', recipe: {format: 'orbcraft-run/1', variants: [{id: 'ice', patch: {palette: 'ice'}}], outputs: [{format: 'png'}, {format: 'map-pdf', paper: 'a4'}]}},
      media: {codecs:{op:'inspect',codecs:true},audio:{op:'inspect',audio:true},system:{op:'inspect',topic:'system'}},
      help: 'Inspect science for numerical models. Batch uses op. Omit op in MCP arguments or call(op, args). Inspect presets for video and model examples, or planet, gas, system, map or hex for fields. Arrays replace. Patch null removes a field.',
    }
    case 'science': return {
      operation:'inspect', models:structuredClone(scienceInputs),
      usage:'Supply one model per call. No scene or revision change. SI unless specified. Angles in radians.',
      purpose:{
        tetra:'3D porous solid. Use releaseFaces:"dynamic" to split failed faces during integration and continue with tetra.ref. Request fragments for mass and motion. Use scope "all" for disjoint exterior faces and optional sweep for frozen-shape step cuts. Optional collision ref and event transfer normal speed only (0..60 m/s).',
        hydro:'3D ideal gas SPH. Start with collision.ref, zero-based event and initial energyJkg. Continue from hydro.ref. Set particles:true for the final fields.',
        plastic:'Single material point under successive velocity gradients. SI, stress in Pa, energy per volume.',
        shock:'One-dimensional gas shock tube benchmark with reference errors. Request fields for spatial arrays.',
        voxel:'Illustrative fracture of the incoming pair from a collision with snapshots:true. Use from and zero-based event. eval.from freezes the fragments.',
        orbit:'Elliptic Kepler equation. Mean anomaly to eccentric anomaly.',
        climate:'Illustrative evolution from scenario initial conditions. Optional segments and final temperature PNG.',
        gravity:'Integrate trajectories. Zero mass means a passive tracer. Use stepsPerSample to refine and finalBodies to restart with velocities. Continue with from and durationS.',
        collision:'Positive masses. Bounce, merge or shatter. Use snapshots:true to record changing bodies. Read one snapshot with collision:{from,sample}, or freeze it with eval {from,sample}.',
        binary:'Peters binary radiation rates and time to cutoff within model limits.',
        star:'TOV equilibrium for a polytropic equation of state.',
        relativity:'Black hole scales, shadow and trajectories. Trajectory radius is in GM/c^2.',
      } satisfies Record<ScienceModel,string>,
      continuation:'Use climate.retain on the first run. Pass the latest climate.ref or gravity.ref as from inside that model to advance. eval.from instead creates a playback scene.',
      gravity:{model:'Newtonian point masses, no collision response. Unique body names. Playback spans 4 s.',
        example:{op:'inspect',compact:true,gravity:{durationS:3600,samples:64,span:4e7,bodies:[
          {name:'Primary',color:'#3377cc',radius:6371000,massKg:5.972e24},
          {name:'Probe',color:'#ffffff',radius:100000,massKg:0,x:7000000,vy:7546}]}},
        next:'Pass gravity.ref to eval.from before another gravity solve, then use preview or export.'},
    }
    case 'media': {
      const kinds=mediaCatalog()
      return {kinds,standalone:Object.fromEntries(Object.entries(kinds).map(([kind,items])=>
        [kind,items.filter(item=>!item.requires.length).map(item=>item.format)])),
        profiles:{default:'offline',optional:'realtime',exact:['hex'],overrides:'Explicit scene dimensions and segments take precedence.'},
        batchFormats:Object.keys(runGuide.formats),batch:'Inspect run for frame sequences, tiled posters, glTF and additional batch formats.'}
    }
    case 'presets': return {presets: presetGuide(), help: 'Override preset fields with scene. Export only with name and out.'}
    case 'run': return {...structuredClone(runGuide), outputs: Object.keys(runGuide.formats),
      fonts: 'map-pdf font names a font the host registered (CLI --font name=path); labels default to Helvetica (Latin-1).',
      camera: 'scene.rig: {start:{longitude,latitude,fill}, segments:[{kind:orbit|fly-to|follow|hold, seconds, ...}]}. Inspect planet for fields.'}
    case 'planet': return {
      kind: 'planet', units: 'east and north degrees, metres', data: 'illustrative',
      example: {scene: {seed: 31, radiusM: 3200000, palette: 'ice', segments: 64, width: 512, height: 512}},
      fields: {
        animation: 'Built-in lossless APNG or opaque palette GIF. Use APNG for transparency.',
        surface: 'seed:uint32, radiusM, seaLevelM, exaggeration, profile:offline (default, 768 segments, 2048²) or realtime (64 segments, 512²), segments:even 12..768, palette:archipelago|basalt|ice',
        edits: '[{mode:raise|lower|flatten,longitude,latitude,radiusM,strengthM,targetM?}]',
        view: 'longitude, latitude, fill:0.05..1, background:space|transparent, width and height:even 32..4096',
        video: 'fps:1..60, seconds:0.1..300, turns or path:[{at,longitude,latitude,fill,easing?}] from 0 to 1. Adding a path replaces turns. Removing it defaults to 1 turn.',
        rig: 'rig:{start:{longitude,latitude,fill}, segments:[{kind:orbit,seconds,degrees?,latitude?,fill?,easing?} | {kind:fly-to,seconds,longitude,latitude,fill?,arc?,easing?} | {kind:follow,seconds,body:{orbit:{inclinationDeg,periodS,phaseDeg?,nodeDeg?,rotationPeriodS?}} or {track:[[s,lon,lat]]},fill?,lagS?,blendS?} | {kind:hold,seconds}]}. Easing linear|smooth|smoother|ease-in|ease-out|ease-in-out|sine. Without seconds the clip lasts as long as the rig.',
      },
      preview: ['single', 'quad', 'storyboard'], out: Object.keys(planetFiles), options: structuredClone(mediaLimits),
      video: 'MP4 and WebM require local FFmpeg. Inspect timeline, preview a zero-based frame or request storyboard.',
      models: 'animated includes motion, pbr embeds textures and LODs. unity and unreal use diameterM. Raw STL uses metres. Print uses sizeMm.',
    }
    case 'gas': return {
      kind: 'gas', data: 'Illustrative seeded cloud bands and vortices. No inference of measured weather.',
      example: {kind:'gas',scene:{preset:'ringed',params:{seed:42},longitude:20,latitude:18}},
      presets:['gasGiant','iceGiant','ringed','toxic','nebular'], profile:'offline (default) or realtime',
      fields:{width:'32..4096',height:'32..4096',textureWidth:'even 64..4096, height is half',segments:'8..512',
        longitude:'east degrees',latitude:'north degrees',time:'surface time in seconds',turns:'-100..100',surfaceRate:'0..1000 visual seconds per second, default 0',
        fps:'1..60',duration:'seconds, max 60 and 1800 frames',params:'inspect scene for editable defaults, patch merges individual fields. gasStormScale 0..8, gasRingOpacity 0..1, enabled ring radii 1 < inner < outer <= 100'},
      probe:'longitude, latitude in degrees to baked sRGB at optional frame (default 0)', preview:['single','quad','storyboard'],out:Object.keys(gasFiles),
      animation:'Set surfaceRate above zero for evolving illustrative clouds. Quad uses four longitudes at frame zero, storyboard samples the timeline. GIF and video use a black background. MP4 needs even dimensions.',
    }
    case 'system': return {
      kind: 'system', data: 'Illustrative constant velocities or sampled paths, no gravitational integration.',
      example: {kind:'system',scene:{bodies:[
        {name:'Azure',radius:2,color:'#448ad9'}, {name:'Moon',radius:0.55,color:'#f8d695',x:-5,y:0.7,z:3,vx:2.5},
      ]}},
      units: 'Metres, seconds, +Y up. Orthographic camera looks down -Z. Probe [x,y] at time zero.',
      bodies: '1..64 unique names (1..96 chars), radius 1e-6..1e18, color #rrggbb, optional x,y,z,vx,vy,vz default 0 (absolute limit 1e18).',
      track: 'Optional per body: 2..4096 strictly increasing [seconds,x,y,z] keys covering the body lifetime or whole clip. Linear interpolation, omit velocity and initial position.',
      lifetime: 'Optional startS inclusive, endS exclusive in playback seconds. For collision snapshots, eval with from and sample:"all" to replay at solver contact times.',
      view: 'profile offline (default 1920x1080, 192 segments) or realtime (960x540, 48 segments). width and height 64..4096, vertical span 1e-6..1e18 (10), segments 8..192, background #060c19.',
      time: 'duration 1/60..60 seconds (4), fps integer 1..60 (24), whole frame count. Samples at frame/fps.',
      out: Object.keys(systemFiles), preview:['single','storyboard'],
      video:'Built-in GIF/APNG. FFmpeg required for MP4, WebM and soundtrack. MP4 requires even dimensions. threads controls codec workers. soundtrack combines MP4 with artistic sonification. GIF and APNG loop. WAV is standalone.',
      options: structuredClone({threads:{...mediaLimits.threads,description:'Codec threads for MP4, soundtrack or WebM.'},encoder:mediaLimits.encoder}),
      csv:'Zero-based body_index in scene order. Positions at each video frame.',
    }
    case 'map': return {
      kind: 'map', units: '[east degrees, north degrees]',
      example: {kind: 'map', scene: {projection: 'orthographic', points: [{id: 'a', at: [12, 20], label: 'A'}], lines: [{id: 'r', points: [[12, 20], [30, 5]]}]}},
      projection: ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'],
      view: 'longitude, latitude, zoom:0..14 (omit or patch null for auto fit), width and height:64..4096',
      lines: 'profile:offline (default, SVG 8 decimal places, target 0.05°) or realtime (3 decimal places, 1°). Short great-circle arcs. Add a waypoint for antipodes. GeoJSON samples and splits arcs at seams. Original vertices stay in manifest.scene.',
      limits: '512 points, 256 lines, 20000 line vertices', preview: ['single'], out: Object.keys(mapFiles), png: 'Built-in CPU rasterizer. Check export diagnostics for unsupported glyphs.', pdf: 'One page in points. Helvetica substitutes unsupported glyphs and reports missingGlyphs.',
    }
    case 'hex': return {
      kind: 'hex', units: 'integer [column,row], cost on entry',
      example: {kind: 'hex', scene: {start: [0, 0], maxCost: 4, maxVisited: 1000, blocked: [[0, 1]], costs: [[1, 0, 0]]}},
      offset: ['odd-q', 'even-q', 'odd-r', 'even-r'], maxVisited: '1..5000. At the limit unsettled cells have unknown status.',
      fields: 'start:[x,y], blocked:[[x,y]], costs:[[x,y,entryCost]], integers x/y within ±1000000. maxCost and entryCost:0..10000, default entry 1.',
      preview: ['single'], out: Object.keys(hexFiles), csv: 'Settled grid cells gx,gy,cost with accumulated cost.',
    }
    case 'modules': return {
      headless: ['planet', 'map', 'hex', 'system', 'gas'],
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
