// Material registry (layer: authored). The built-in materials are fictional — chosen for play, not measured — and
// say so; register your own with registerMaterial. Units SI.
import type {PhysicsLayer} from './contract'
import {unregisterEntry} from '../core/registration'

export interface Material {
  id: string
  /** 'authored' for invented settings; a registrant with measured data may say 'physics' and cite it in `source`. */
  layer: PhysicsLayer
  source?: string
  densityKgpm3: number
  youngsModulusPa: number
  poissonRatio: number
  /** Onset of permanent deformation. */
  yieldStrengthPa: number
  /** Breaks at this stress. */
  ultimateStrengthPa: number
  /** Shear yield as a fraction of the tensile yield (von Mises: 1/√3). */
  shearYieldRatio: number
  /** Basquin S–N curve: N(Sa) = 1e6 (fatigueStrengthPa / Sa)^fatigueExponent; no damage below enduranceLimitPa. */
  fatigueStrengthPa: number
  fatigueExponent: number
  enduranceLimitPa: number
  /** Share of each overload beyond yield that stays as permanent set (0..1; 1 is perfectly plastic). */
  plasticity: number
  specificHeatJpkgK: number
  conductivityWpmK: number
  emissivity: number
  /** Yield and ultimate strength fall by this fraction per kelvin above the reference temperature. */
  softeningPerK: number
  referenceTemperatureK: number
}

const BUILT_IN: readonly Material[] = [
  {id: 'lattice-alloy', layer: 'authored', source: 'fictional, orbcraft 0.24.0', densityKgpm3: 4200, youngsModulusPa: 140e9, poissonRatio: 0.31,
    yieldStrengthPa: 820e6, ultimateStrengthPa: 960e6, shearYieldRatio: 0.577, fatigueStrengthPa: 480e6, fatigueExponent: 9, enduranceLimitPa: 300e6,
    plasticity: 0.8, specificHeatJpkgK: 540, conductivityWpmK: 18, emissivity: 0.35, softeningPerK: 0.0008, referenceTemperatureK: 293},
  {id: 'composite-plate', layer: 'authored', source: 'fictional, orbcraft 0.24.0', densityKgpm3: 1750, youngsModulusPa: 70e9, poissonRatio: 0.28,
    yieldStrengthPa: 600e6, ultimateStrengthPa: 640e6, shearYieldRatio: 0.45, fatigueStrengthPa: 380e6, fatigueExponent: 12, enduranceLimitPa: 220e6,
    plasticity: 0.25, specificHeatJpkgK: 1050, conductivityWpmK: 4, emissivity: 0.85, softeningPerK: 0.0015, referenceTemperatureK: 293},
  {id: 'resonant-ceramic', layer: 'authored', source: 'fictional, orbcraft 0.24.0', densityKgpm3: 3100, youngsModulusPa: 310e9, poissonRatio: 0.22,
    yieldStrengthPa: 900e6, ultimateStrengthPa: 910e6, shearYieldRatio: 0.5, fatigueStrengthPa: 520e6, fatigueExponent: 16, enduranceLimitPa: 400e6,
    plasticity: 0.02, specificHeatJpkgK: 800, conductivityWpmK: 30, emissivity: 0.9, softeningPerK: 0.0002, referenceTemperatureK: 293},
  {id: 'damping-polymer', layer: 'authored', source: 'fictional, orbcraft 0.24.0', densityKgpm3: 1150, youngsModulusPa: 3e9, poissonRatio: 0.4,
    yieldStrengthPa: 60e6, ultimateStrengthPa: 90e6, shearYieldRatio: 0.577, fatigueStrengthPa: 30e6, fatigueExponent: 6, enduranceLimitPa: 12e6,
    plasticity: 0.95, specificHeatJpkgK: 1900, conductivityWpmK: 0.3, emissivity: 0.92, softeningPerK: 0.006, referenceTemperatureK: 293},
]

let registry: Map<string, Material> | undefined
const table = () => registry ??= new Map(BUILT_IN.map(m => [m.id, m]))

/** Register (or replace) a material. Returns the frozen copy stored. */
export function registerMaterial(material: Material): Material {
  const numbers = Object.entries(material).filter(([, v]) => typeof v === 'number') as [string, number][]
  if (!material.id || numbers.some(([, v]) => !Number.isFinite(v)) || !(material.densityKgpm3 > 0) || !(material.youngsModulusPa > 0)
    || !(material.yieldStrengthPa > 0) || !(material.ultimateStrengthPa >= material.yieldStrengthPa) || !(material.poissonRatio > -1 && material.poissonRatio < 0.5)
    || !(material.plasticity >= 0 && material.plasticity <= 1)) throw new RangeError('Invalid material ' + material.id)
  const copy = Object.freeze({...material})
  table().set(copy.id, copy)
  return copy
}
/**
 * Takes a registered material out again (0.48): a built-in it replaced comes back; a built-in itself stays. True when a
 * registration was taken out.
 */
export function unregisterMaterial(id: string): boolean {return unregisterEntry(table(), id, BUILT_IN.find(m => m.id === id))}
export function getMaterial(id: string): Material {
  const m = table().get(id)
  if (!m) throw new RangeError('Unknown material ' + id)
  return m
}
export function listMaterials(): Material[] {return [...table().values()]}

/** Shear modulus E / (2 (1 + ν)). */
export const shearModulusPa = (m: Material) => m.youngsModulusPa / (2 * (1 + m.poissonRatio))
/** Spring stiffnesses of a connection of cross-section `areaM2` and length `lengthM`: E A / L and G A / L. */
export function connectionStiffness(m: Material, areaM2: number, lengthM: number) {
  return {axialStiffnessNpm: m.youngsModulusPa * areaM2 / lengthM, shearStiffnessNpm: shearModulusPa(m) * areaM2 / lengthM}
}
/** Yield strength at a temperature (linear softening, never below zero). */
export function yieldAt(m: Material, temperatureK = m.referenceTemperatureK) {
  return m.yieldStrengthPa * Math.max(0, 1 - m.softeningPerK * Math.max(0, temperatureK - m.referenceTemperatureK))
}
export function ultimateAt(m: Material, temperatureK = m.referenceTemperatureK) {
  return m.ultimateStrengthPa * Math.max(0, 1 - m.softeningPerK * Math.max(0, temperatureK - m.referenceTemperatureK))
}
/** Cycles to failure at stress amplitude `amplitudePa` (Infinity at or below the endurance limit). */
export function cyclesToFailure(m: Material, amplitudePa: number) {
  if (amplitudePa <= m.enduranceLimitPa) return Infinity
  return 1e6 * (m.fatigueStrengthPa / amplitudePa) ** m.fatigueExponent
}
