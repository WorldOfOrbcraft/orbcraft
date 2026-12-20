/** The five projections createProjection knows without registration. */
export const coreProjectionIds = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'] as const
/** The projections of `@dajiaohuang/orbcraft/projections`, known by createProjection once registered. */
export const extendedProjectionIds = [
  'azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic', 'satellite',
  'conic-conformal', 'conic-equal-area', 'conic-equidistant', 'transverse-mercator',
  'miller', 'gall-stereographic', 'lambert-cylindrical-equal-area', 'behrmann', 'gall-peters',
  'mollweide', 'robinson', 'winkel-tripel', 'eckert-1', 'eckert-2', 'eckert-3', 'eckert-4', 'eckert-5', 'eckert-6',
  'hammer', 'aitoff', 'sinusoidal', 'wagner-4', 'wagner-6', 'wagner-7', 'wagner-8', 'kavrayskiy-7',
  'natural-earth-2', 'patterson', 'times', 'craster-parabolic', 'boggs-eumorphic', 'foucaut', 'loximuthal',
  'mt-flat-polar-parabolic', 'mt-flat-polar-quartic', 'mt-flat-polar-sinusoidal', 'nell-hammer',
  'van-der-grinten', 'bonne', 'polyconic',
  // Since 0.18.0 (docs/proj-0180.md): more of d3-geo-projection, its interrupted maps and its star maps, cut at their seams.
  'august', 'baker', 'bottomley', 'bromley', 'collignon', 'eisenlohr',
  'fahey', 'foucaut-sinusoidal', 'ginzburg-4', 'ginzburg-5', 'ginzburg-8',
  'guyou', 'hill', 'homolosine', 'hufnagel', 'hyperelliptical', 'lagrange',
  'larrivee', 'laskowski', 'rectangular-polyconic', 'van-der-grinten-2', 'van-der-grinten-3', 'interrupted-homolosine',
  'interrupted-mollweide', 'interrupted-boggs', 'interrupted-sinusoidal', 'berghaus',
  'peirce-quincuncial', 'gringorten-quincuncial',
  // Since 0.49 (docs/guides/projection-tools.md): PROJ's and Snyder's pseudocylindrical families, named standard parallels
  // of the cylinders, two transverse cylinders and more of d3-geo-projection.
  'wagner-1', 'wagner-2', 'wagner-3', 'putnins-p2', 'putnins-p3', 'putnins-p3p', 'putnins-p4p', 'putnins-p5',
  'putnins-p5p', 'putnins-p6', 'putnins-p6p', 'werenskiold-1', 'kavrayskiy-5', 'quartic-authalic',
  'mcbryde-thomas-sine', 'hatano', 'winkel-1', 'hobo-dyer', 'trystan-edwards', 'smyth-equal-surface', 'balthasart',
  'tobler-world-in-a-square', 'braun', 'gall-isographic', 'cassini', 'transverse-cylindrical-equal-area', 'airy',
  'nicolosi', 'ginzburg-6', 'ginzburg-9', 'eckert-greifendorff',
] as const
