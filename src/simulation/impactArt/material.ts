// How each body material responds to a hit. Free-form material strings are matched by keyword ("ice moon",
// "Ocean world", "gas giant", "red dwarf star"); unmatched strings fall back to rock. These are authored looks,
// not material physics.
import {mix, parseColor, scale, type RGB} from './palette'

export type MaterialKind = 'rock' | 'lava' | 'metal' | 'ice' | 'ocean' | 'gas' | 'star'

export interface MaterialStyle {
  readonly kind: MaterialKind
  /** Body colour of the source event, parsed. */
  readonly body: RGB
  /** Tint mixed into cooling ejecta. */
  readonly tint: RGB
  /** Unlit solid colour of thrown fragments. */
  readonly solid: RGB
  /** Multipliers of fragment count, spark count, dark dust and light vapour. */
  readonly chunks: number
  readonly sparks: number
  readonly dust: number
  readonly vapor: number
  readonly vaporColor: RGB
  readonly dustColor: RGB
  /** Fragments are translucent shards with lit edges instead of dark rock with molten faces. */
  readonly shard: boolean
  /** Added to every heat value (a star burns hotter, ice flashes to vapour cooler). */
  readonly heat: number
  /** Cooling time multiplier of the contact face and fragments. */
  readonly hold: number
  /** Swirl of plumes in radians over their flight. */
  readonly curl: number
  /** Ionised filament colour and amount (0 none). */
  readonly filament: RGB
  readonly filaments: number
  /** Flash weight. */
  readonly flash: number
}

const KEYWORDS: readonly (readonly [MaterialKind, RegExp])[] = [
  ['star', /star|sun|solar|stellar|plasma|dwarf|pulsar|nova/i],
  ['gas', /gas|giant|jovian|cloud|atmo|neptun|jupit|saturn|uran|helium|hydrogen/i],
  ['ice', /ice|icy|frost|snow|glacier|comet|cryo|frozen/i],
  ['ocean', /ocean|water|sea|aqua|hydro|wet|marine/i],
  ['lava', /lava|magma|molten|volcan|fire|hell/i],
  ['metal', /metal|iron|nickel|steel|core|\bore\b/i],
  ['rock', /rock|stone|terr|desert|dust|moon|crust|silic|basalt|earth|forest|planet/i],
]

/** The material family named by `text`, rock when nothing matches. */
export function materialKind(text: string | undefined): MaterialKind {
  if (typeof text === 'string') for (const [kind, re] of KEYWORDS) if (re.test(text)) return kind
  return 'rock'
}

export function materialStyle(text: string | undefined, color: string | undefined): MaterialStyle {
  const kind = materialKind(text)
  const body = parseColor(color, [150, 120, 100])
  const base = {kind, body, shard: false, heat: 0, hold: 1, curl: .25, filaments: 1, flash: 1}
  switch (kind) {
    case 'ice': return {...base, tint: mix(body, [200, 232, 255], .6), solid: mix(body, [190, 220, 245], .55),
      chunks: .8, sparks: .8, dust: .1, vapor: 1, vaporColor: [214, 234, 255], dustColor: [70, 90, 110],
      shard: true, heat: -.22, hold: .55, filament: [150, 220, 255], filaments: .8}
    case 'ocean': return {...base, tint: mix(body, [150, 205, 255], .55), solid: scale(mix(body, [50, 45, 42], .6), .8),
      chunks: .45, sparks: 1, dust: .25, vapor: 1.3, vaporColor: [228, 238, 248], dustColor: [60, 62, 66],
      heat: -.1, hold: .7, filament: [170, 210, 255], filaments: .9}
    case 'gas': return {...base, tint: mix(body, [255, 236, 210], .25), solid: body,
      chunks: 0, sparks: 1.25, dust: 0, vapor: 1.1, vaporColor: mix(body, [255, 240, 220], .35), dustColor: scale(body, .4),
      heat: -.05, hold: .8, curl: 1.1, filament: [235, 170, 255], filaments: .7}
    case 'star': return {...base, tint: mix(body, [255, 220, 150], .5), solid: body,
      chunks: 0, sparks: 1.4, dust: 0, vapor: .35, vaporColor: mix(body, [255, 200, 120], .5), dustColor: [0, 0, 0],
      heat: .35, hold: 2.2, curl: .7, filament: [255, 214, 150], filaments: 1.8, flash: 1.3}
    case 'lava': return {...base, tint: mix(body, [255, 120, 40], .5), solid: [46, 22, 16],
      chunks: 1.1, sparks: 1.1, dust: .85, vapor: 0, vaporColor: [0, 0, 0], dustColor: [52, 36, 30],
      heat: .15, hold: 1.7, filament: [200, 170, 255]}
    case 'metal': return {...base, tint: mix(body, [255, 236, 200], .5), solid: scale(mix(body, [70, 72, 78], .5), .7),
      chunks: .9, sparks: 1.5, dust: .5, vapor: 0, vaporColor: [0, 0, 0], dustColor: [48, 46, 50],
      heat: .08, hold: 1.2, filament: [190, 200, 255], filaments: 1.2}
    default: return {...base, tint: mix(body, [255, 160, 90], .35), solid: scale(mix(body, [40, 32, 28], .65), .85),
      chunks: 1, sparks: 1, dust: 1, vapor: 0, vaporColor: [0, 0, 0], dustColor: scale(mix(body, [60, 48, 40], .7), .75),
      filament: [196, 176, 255]}
  }
}
