// Shapes of real bodies of the solar system (0.18.0, `@dajiaohuang/orbcraft/geodesy/bodies`): the triaxial radii of
// NAIF's generic PCK pck00011.tpc (N. Bachman, NAIF, 2022-12-27; sha-256 3dff7b1d…acb310ee28bb1), whose principal
// source is the IAU WGCCRE report for 2015 (Archinal et al. 2018, Celestial Mechanics and Dynamical Astronomy 130:22).
// Only the BODYnnn_RADII assignments in the kernel's data blocks are used (not historical values quoted in its
// comments), converted from kilometres to metres and nothing else; tests/unit/bodies-0180.spec.ts reads the kernel
// when a copy is at hand and compares every row.
//
// Scientific data only: a fictional or authored world is not added here; a site gives its own radii (any object with
// `radii`, see `BodyRadii`) to `bodyShape`, and says where they come from in its own `source`. Radii are shapes, not
// time-dependent values: they have no epoch. Orientation (pole, prime meridian) is not here. Equal axes are the
// source's spherical approximation, not a claim that the body is a sphere. The radii lie along the body-fixed x axis
// (towards 0° E), y (90° E) and z (north pole), the axes of `triaxialEllipsoid` (/guides) and /geodesy/triaxial.

/** A body's ellipsoid: three semi-axes in metres along body-fixed x, y and z, and where they come from. */
export interface BodyRadii {
  readonly id: string
  readonly radii: readonly [number, number, number]
  /** Where the radii come from: 'pck00011' for the presets; an authored world states its own. */
  readonly source: string
}
export interface BodyPreset extends BodyRadii {
  readonly name: string
  /** NAIF integer ID (as in the kernel). */
  readonly naif: number
  readonly kind: 'star' | 'planet' | 'dwarf planet' | 'satellite' | 'asteroid' | 'comet'
  /** The id of the body it orbits, for satellites. */
  readonly parent?: string
  readonly source: 'pck00011'
}

/** The source of the presets. */
export const PCK00011 = /* @__PURE__ */ Object.freeze({
  kernel: 'pck00011.tpc',
  url: 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc',
  sha256: '3dff7b1dbeceaa01f25467767d3fa25816051c85d162d1edf04acb310ee28bb1',
  published: '2022-12-27',
  report: 'Archinal, B.A. et al. (2018) Report of the IAU Working Group on Cartographic Coordinates and Rotational Elements: 2015. Celest. Mech. Dyn. Astron. 130:22',
})

// id, name, NAIF id, kind (s star, p planet, d dwarf planet, m satellite, a asteroid), parent, radii in km.
const TABLE = `sun Sun 10 s - 695700 695700 695700
mercury Mercury 199 p - 2440.53 2440.53 2438.26
venus Venus 299 p - 6051.8 6051.8 6051.8
earth Earth 399 p - 6378.1366 6378.1366 6356.7519
mars Mars 499 p - 3396.19 3396.19 3376.20
jupiter Jupiter 599 p - 71492 71492 66854
saturn Saturn 699 p - 60268 60268 54364
uranus Uranus 799 p - 25559 25559 24973
neptune Neptune 899 p - 24764 24764 24341
pluto Pluto 999 d - 1188.3 1188.3 1188.3
moon Moon 301 m earth 1737.4 1737.4 1737.4
phobos Phobos 401 m mars 13.0 11.4 9.1
deimos Deimos 402 m mars 7.8 6.0 5.1
io Io 501 m jupiter 1829.4 1819.4 1815.7
europa Europa 502 m jupiter 1562.6 1560.3 1559.5
ganymede Ganymede 503 m jupiter 2631.2 2631.2 2631.2
callisto Callisto 504 m jupiter 2410.3 2410.3 2410.3
amalthea Amalthea 505 m jupiter 125 73 64
mimas Mimas 601 m saturn 207.8 196.7 190.6
enceladus Enceladus 602 m saturn 256.6 251.4 248.3
tethys Tethys 603 m saturn 538.4 528.3 526.3
dione Dione 604 m saturn 563.4 561.3 559.6
rhea Rhea 605 m saturn 765.0 763.1 762.4
titan Titan 606 m saturn 2575.15 2574.78 2574.47
hyperion Hyperion 607 m saturn 180.1 133.0 102.7
iapetus Iapetus 608 m saturn 745.7 745.7 712.1
phoebe Phoebe 609 m saturn 109.4 108.5 101.8
ariel Ariel 701 m uranus 581.1 577.9 577.7
umbriel Umbriel 702 m uranus 584.7 584.7 584.7
titania Titania 703 m uranus 788.9 788.9 788.9
oberon Oberon 704 m uranus 761.4 761.4 761.4
miranda Miranda 705 m uranus 240.4 234.2 232.9
triton Triton 801 m neptune 1352.6 1352.6 1352.6
nereid Nereid 802 m neptune 170 170 170
proteus Proteus 808 m neptune 218 208 201
charon Charon 901 m pluto 606 606 606
ceres Ceres 2000001 d - 487.3 487.3 446
vesta Vesta 2000004 a - 289 280 229
himalia Himalia 506 m jupiter 85 85 85
elara Elara 507 m jupiter 40 40 40
pasiphae Pasiphae 508 m jupiter 18 18 18
sinope Sinope 509 m jupiter 14 14 14
lysithea Lysithea 510 m jupiter 12 12 12
carme Carme 511 m jupiter 15 15 15
ananke Ananke 512 m jupiter 10 10 10
leda Leda 513 m jupiter 5 5 5
thebe Thebe 514 m jupiter 58 49 42
adrastea Adrastea 515 m jupiter 10 8 7
metis Metis 516 m jupiter 30 20 17
janus Janus 610 m saturn 101.7 93.0 76.3
epimetheus Epimetheus 611 m saturn 64.9 57.3 53.0
helene Helene 612 m saturn 22.5 19.6 13.3
telesto Telesto 613 m saturn 16.3 11.8 9.8
calypso Calypso 614 m saturn 15.3 9.3 6.3
atlas Atlas 615 m saturn 20.5 17.8 9.4
prometheus Prometheus 616 m saturn 68.2 41.6 28.2
pandora Pandora 617 m saturn 52.2 40.8 31.5
pan Pan 618 m saturn 17.2 15.4 10.4
methone Methone 632 m saturn 1.94 1.29 1.21
pallene Pallene 633 m saturn 2.88 2.08 1.8
polydeuces Polydeuces 634 m saturn 1.5 1.2 1.0
daphnis Daphnis 635 m saturn 4.6 4.5 2.8
anthe Anthe 649 m saturn 0.5 0.5 0.5
aegaeon Aegaeon 653 m saturn 0.7 0.25 0.2
cordelia Cordelia 706 m uranus 13 13 13
ophelia Ophelia 707 m uranus 15 15 15
bianca Bianca 708 m uranus 21 21 21
cressida Cressida 709 m uranus 31 31 31
desdemona Desdemona 710 m uranus 27 27 27
juliet Juliet 711 m uranus 42 42 42
portia Portia 712 m uranus 54 54 54
rosalind Rosalind 713 m uranus 27 27 27
belinda Belinda 714 m uranus 33 33 33
puck Puck 715 m uranus 77 77 77
naiad Naiad 803 m neptune 29 29 29
thalassa Thalassa 804 m neptune 40 40 40
despina Despina 805 m neptune 74 74 74
galatea Galatea 806 m neptune 79 79 79
larissa Larissa 807 m neptune 96 96 96
psyche Psyche 2000016 a - 139.5 116 94.5
lutetia Lutetia 2000021 a - 62.0 50.5 46.5
52-europa 52_Europa 2000052 a - 189.5 165 124.5
ida Ida 2431010 a - 26.8 12.0 7.6
mathilde Mathilde 2000253 a - 33 24 23
eros Eros 2000433 a - 17.0 5.5 5.5
davida Davida 2000511 a - 180 147 127
gaspra Gaspra 9511010 a - 9.1 5.2 4.4
steins Steins 2002867 a - 3.24 2.73 2.04
toutatis Toutatis 2004179 a - 2.13 1.015 0.85
itokawa Itokawa 2025143 a - 0.268 0.147 0.104
halley Halley 1000036 c - 8.0 4.0 4.0
tempel-1 Tempel_1 1000093 c - 3.0 3.0 3.0
borrelly Borrelly 1000005 c - 4.22 4.22 4.22
wild-2 Wild_2 1000107 c - 2.7 1.9 1.5
churyumov-gerasimenko Churyumov-Gerasimenko 1000012 c - 2.40 1.55 1.20`

const KINDS = {s: 'star', p: 'planet', d: 'dwarf planet', m: 'satellite', a: 'asteroid', c: 'comet'} as const
let presets: readonly BodyPreset[] | undefined

/** All 95 bodies with radii in pck00011 data blocks. */
export function bodyPresets(): readonly BodyPreset[] {
  return presets ??= Object.freeze(TABLE.split('\n').map(line => {
    const [id, name, naif, kind, parent, a, b, c] = line.split(' ')
    // Kilometres to metres by the decimal exponent, so that 207.8 km reads as exactly 207800 m.
    const radii = Object.freeze([Number(a + 'e3'), Number(b + 'e3'), Number(c + 'e3')]) as readonly [number, number, number]
    return Object.freeze({id, name:name.replaceAll('_', ' '), naif: +naif, kind: KINDS[kind as keyof typeof KINDS], ...(parent !== '-' ? {parent} : {}), radii, source: 'pck00011' as const})
  }))
}
/** A preset by id (lower-case English name, e.g. 'mimas') or NAIF ID. */
export function bodyPreset(id: string | number): BodyPreset | undefined {
  const aliases: Record<string,string> = {'52 europa':'52-europa', '1p/halley':'halley', '9p/tempel 1':'tempel-1', '19p/borrelly':'borrelly', '81p/wild 2':'wild-2', '67p/churyumov-gerasimenko':'churyumov-gerasimenko'}
  const key = typeof id === 'string' ? (aliases[id.toLowerCase()] ?? id) : id
  return bodyPresets().find(body => typeof key === 'number' ? body.naif === key : body.id === key)
}
/**
 * The shape `triaxialEllipsoid` (/guides) takes, for a preset or any body with radii (an authored world's own), with
 * the kind of latitude its coordinates use. IAU cartographic coordinates of most bodies are planetocentric.
 */
export function bodyShape(body: BodyRadii | string, latitude: 'planetocentric' | 'planetographic') {
  const found = typeof body === 'string' ? bodyPreset(body) : body
  if (!found) throw new RangeError(`bodyShape: no preset ${body as string}`)
  const [a, b, c] = found.radii
  if (![a, b, c].every(r => r > 0 && r < Infinity)) throw new RangeError(`bodyShape: ${found.id} has no positive radii`)
  return {a, b, c, latitude}
}
/** The radius of the sphere of the same volume, (abc)^⅓, in metres: derived from the radii, not a value of the source. */
export function volumetricRadius(body: BodyRadii) {
  const [a, b, c] = body.radii
  return Math.cbrt(a * b * c)
}
