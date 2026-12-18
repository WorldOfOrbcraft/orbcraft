import type * as THREE from 'three'

/**
 * Compile the 0.30 air options into a shader only while they are on (docs/render-0300.md): `OC_AIR_POINT_LIGHTS` while
 * point sources light the layers (`ocPointLayers`), `OC_AIR_ECLIPSE_TRANSPORT` while the multiple-scattering term
 * takes the shadowed air's surroundings (`ocAirOzone.w`). Off, the program is the 0.29 source, so its output is the
 * 0.29 output to the bit; switching recompiles once. Checked before each draw from the uniforms the material reads.
 */
export function syncAirDefines(material: THREE.ShaderMaterial, uniforms: Record<string, THREE.IUniform>) {
  const prior = material.onBeforeRender
  material.onBeforeRender = function (...args: Parameters<THREE.Material['onBeforeRender']>) {
    const defines = material.defines ?? (material.defines = {})
    const layers = (uniforms.ocPointLayers?.value ?? 0) > 0, transport = (uniforms.ocAirOzone?.value?.w ?? 0) > 0
    let changed = false
    for (const [name, on] of [['OC_AIR_POINT_LIGHTS', layers], ['OC_AIR_ECLIPSE_TRANSPORT', transport]] as const) {
      if (on === name in defines) continue
      if (on) defines[name] = ''; else delete defines[name]
      changed = true
    }
    if (changed) material.needsUpdate = true
    prior.apply(this, args)
  }
}
