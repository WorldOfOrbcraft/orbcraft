// All of these layers may be sampled together by one mapped, painted ocean.
// The bake outputs and first two field planes each occupy consecutive slots.
export const discUnits = {
  bakeLayer: 0, bakeMaterial: 1, bakeSlope: 2,
  field: 3, motion: 4,
  image: 5, rings: 6, cloud: 7, relief: 8,
  waterPlane: 9, waterMask: 10,
  // The physical variant (0.49): night emission mask and the air's table.
  night: 11, airTable: 12,
} as const
