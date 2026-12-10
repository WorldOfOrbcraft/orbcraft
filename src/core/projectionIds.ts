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
] as const
