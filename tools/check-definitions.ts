// One definition per concept (0.23.0): refuses a new copy of the angle constants, the longitude wrap, the unit-sphere
// arithmetic, the stream probe, the graticule ranking and (0.24.0) the name standing and verification tables outside
// the module that owns each, and (0.25.0) the coordinate packing and label markers. Part of `bun run check`.
// Usage: bun tools/check-definitions.ts   (exit code 1 and a list of places when a rule is broken)
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

interface Rule {
  name: string
  /** Matched against each line (comments included; write the pattern so prose does not match). */
  pattern: RegExp
  /** The module that owns the concept. */
  home: readonly string[]
  /** Files that keep a copy for now, each with the reason (to be emptied, not grown). */
  allowed?: Readonly<Record<string, string>>
  hint: string
}

const otherLine = 'owned by another 0.23.0 line this round; switch to the shared module when that line merges'
const rules: Rule[] = [
  {
    name: 'RAD/DEG constant',
    pattern: /(?:\b(?:const|let|var)\s+|,\s*)\w+\s*=\s*(?:(?:Math\.)?PI\s*\/\s*180|180\s*\/\s*(?:Math\.)?PI)\b/,
    home: ['src/core/angles.ts'],
    allowed: {'src/content/seeds.ts': otherLine, 'src/content/spatial.ts': otherLine},
    hint: "import {RAD, DEG} from 'core/angles'",
  },
  {
    name: 'longitude wrap formula',
    pattern: /%\s*360\s*\+\s*(?:360|540)\)\s*%\s*360\s*-\s*180\b/,
    home: ['src/core/angles.ts'],
    hint: "wrapLongitude(value, seam) or shorterTurn(from, to) from 'core/angles'",
  },
  {
    name: 'wrapLongitude definition',
    pattern: /\b(?:function|const|let|var)\s+wrapLongitude\b/,
    home: ['src/core/angles.ts', 'src/geodesy/sphere.ts'],
    hint: "core/angles wrapLongitude; ./geodesy keeps a deprecated alias",
  },
  {
    name: 'great-circle function definition',
    pattern: /\b(?:function|const|let|var)\s+(?:centralAngle|initialBearing|interpolateGreatCircle|greatCircleInterpolator|destinationByAngle|toUnitVector|fromUnitVector|vectorAngle|fromUnitVectorTo|arcAngle|arcAngleOfVectors)\b/,
    home: ['src/core/sphereMath.ts'],
    hint: "import it from 'core/sphereMath'",
  },
  {
    name: 'acos of a dot product (loses short arcs)',
    pattern: /Math\.acos\(Math\.max\(-1,\s*Math\.min\(1,\s*(?:dot\(|\w+\s*\*\s*\w+\s*\+\s*\w+\s*\*\s*\w+\s*\+)/,
    home: [],
    allowed: {'src/content/seeds.ts': otherLine},
    hint: "vectorAngle or centralAngle of 'core/sphereMath' (atan2)",
  },
  {
    name: 'hillshade formula (0.24.0)',
    pattern: /Math\.sqrt\(1\s*\+\s*(\w+)\s*\*\s*\1\s*\+\s*(\w+)\s*\*\s*\2\)|Math\.atan\(Math\.hypot\(\w+,\s*\w+\)\)/,
    home: ['src/terrain/hillshade.ts'],
    hint: "hillshadeShade, hillshadeGridInto or hillshadeGrid of './terrain'",
  },
  {
    name: 'stream point probe',
    pattern: /\.stream\(\{\s*point\s*\(/,
    home: ['src/core/streamProbe.ts'],
    allowed: {'src/overlays/caps.ts': 'probes with the postclip swapped out and compares with projection(point): a different question'},
    hint: "streamProbe(projection, {offCanvas}) from 'core/streamProbe'",
  },
  {
    name: 'graticule ranking',
    pattern: /\[90,\s*60,\s*45,\s*30,\s*20,\s*15,\s*10,\s*5,\s*2,\s*1,/,
    home: ['src/guides/graticuleRank.ts'],
    hint: "import {graticuleRank} from 'guides/graticuleRank'",
  },
  // 0.24.0 lib-content-0240: the reader tables of name standings and verifications live in content/names.
  {
    name: 'name standing or verification label table',
    pattern: /\b(?:editorial:\s*\{en:\s*'Coined by this site'|unverified:\s*\{en:\s*'To be checked')/,
    home: ['src/content/names.ts'],
    hint: "NAME_STANDING_LABELS / NAME_VERIFICATION_LABELS (or nameStandingLabel / nameVerificationLabel with a registry) from 'content/names'",
  },
  // 0.25.0 lib-content-0250: the reader table of claim natures lives beside them (ClaimBadge had its own).
  {
    name: 'claim nature label table',
    pattern: /\billustrative:\s*(?:\{en:\s*)?'[Ii]llustrative'/,
    home: ['src/content/names.ts'],
    hint: "CLAIM_NATURE_LABELS (or claimNatureLabel with a registry) from 'content/names'",
  },
  // 0.24.0 lib-physics: one Stefan–Boltzmann constant and one quaternion rotation for orbcraft/physics.
  {
    name: 'Stefan–Boltzmann constant',
    pattern: /\b5\.67(?:0374419)?e-8\b/,
    home: ['src/physics/contract.ts'],
    hint: "import {STEFAN_BOLTZMANN} from 'physics/contract'",
  },
  {
    name: 'quaternion rotation of a vector',
    pattern: /2 \* \(y \* v\[2\] - z \* v\[1\]\)/,
    home: ['src/physics/math.ts'],
    hint: "rotate(q, v) from 'physics/math'",
  },
  // 0.25.0 lib-labels: one packing of coordinate pairs for Worker transfer, one disc-to-box marker test.
  {
    name: 'coordinate pair packing for transfer',
    pattern: /\b(?:function|const|let|var)\s+(?:packCoordinates|unpackCoordinates|packDetail|unpackDetail)\b/,
    home: ['src/render/workerTransfer.ts'],
    hint: "packCoordinates / unpackCoordinates / coordinateTransfer of './render/worker'",
  },
  {
    name: 'label marker index',
    pattern: /\b(?:function|const|let|var)\s+labelMarkers\b/,
    home: ['src/labels/markers.ts'],
    hint: "labelMarkers of './labels' (LabelLayoutOptions.markers)",
  },
  // 0.27.0 lib-themes: the default colours of the map painters are the default theme's (darkScientific, dark).
  {
    name: 'default map colour (0.27.0)',
    pattern: /['"`](?:#28506e|#6f8f6a|#f4f1e8|#6ddab1|#d5f7e8|#071c18|#f2b05e|#e5654b|#102c43|#4c7185|rgba\(20,\s*25,\s*30,\s*\.75\))['"`]/,
    home: ['src/overlays/theme.ts'],
    allowed: {'src/react/content/EvidenceList.tsx': 'DispersalLegend (react/content, another module): its default colour is the route colour; switch to DEFAULT_MAP_THEME.route.color when that module is next changed'},
    hint: "DEFAULT_MAP_THEME, regionColors, pointStyleOf or canvasStyleOf of './overlays/theme'",
  },
]

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (/\.(?:ts|tsx|mts)$/.test(name) && !name.endsWith('.d.ts')) yield path
  }
}

const problems: string[] = [], used = new Set<string>()
for (const path of files(join(root, 'src'))) {
  const file = relative(root, path).split(sep).join('/')
  const lines = readFileSync(path, 'utf8').split('\n')
  for (const rule of rules) {
    if (rule.home.includes(file)) continue
    lines.forEach((line, i) => {
      if (!rule.pattern.test(line)) return
      if (rule.allowed?.[file]) {used.add(`${rule.name}|${file}`); return}
      problems.push(`${file}:${i + 1}: ${rule.name} outside ${rule.home.join(', ') || 'any module'}; use ${rule.hint}`)
    })
  }
}
// An exception nobody needs any more is removed, so the list only shrinks.
for (const rule of rules) for (const file of Object.keys(rule.allowed ?? {})) {
  if (!used.has(`${rule.name}|${file}`)) problems.push(`tools/check-definitions.ts: ${file} no longer has a ${rule.name}; remove its exception`)
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`check-definitions: ${rules.length} rules, one definition each`)
