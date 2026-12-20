/** Paper sizes in millimetres (ISO 216 A series and two US sizes), portrait. */
export const paperSizes = Object.freeze({
  a0: [841, 1189], a1: [594, 841], a2: [420, 594], a3: [297, 420], a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], tabloid: [279.4, 431.8],
} as const)
export type PaperSize = keyof typeof paperSizes

