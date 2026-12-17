// 0.28 three: hillshade below sea level on the GPU surface (docs/planet-028-surface.md).
import {test} from 'bun:test'
import assert from 'node:assert/strict'
import {createSurfaceMaterial} from '../../src/three/material.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'

test('shadeSea is off by default, set per style call and reset by the next one', () => {
  const surface = createSurfaceMaterial(), uniforms = surface.material.uniforms
  try {
    assert.equal(uniforms.shadeSea.value, 0)
    surface.setTerrainStyle({palette: 'relief', hillshade: true, shadeSea: true})
    assert.equal(uniforms.shadeSea.value, 1); assert.equal(uniforms.hillshadeOn.value, 1)
    // A style call replaces the whole style, as before: sites that never pass it keep the land-only shading.
    surface.setTerrainStyle({hillshade: true})
    assert.equal(uniforms.shadeSea.value, 0)
    // Without hillshade the option changes nothing the shader reads.
    surface.setTerrainStyle({shadeSea: true}); assert.equal(uniforms.hillshadeOn.value, 0)
    assert.match(surface.material.fragmentShader, /hillshadeOn>0\.&&\(elevation>=0\.\|\|shadeSea>0\.\)/)
  } finally {surface.dispose()}
})

test('a PlanetObject keeps its style across frames and disposes its surface', () => {
  const body = {id: 'p', name: 'p', radiusM: 3389500, coordinates: 'body-fixed-east-north-degrees' as const}
  const planet = new PlanetObject(body), grid = {width: 3, height: 3, values: new Float32Array([-8000, 0, 2000, -4000, 100, 9000, -100, 0, 0]), bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  planet.surface.setTerrainStyle({hillshade: true, shadeSea: true})
  planet.updateFrame(body, grid, [], null, 0, 4, true)
  planet.updateFrame(body, grid, [], null, 0, 8, true)
  assert.equal(planet.surface.material.uniforms.shadeSea.value, 1)
  let disposed = 0
  planet.surface.material.addEventListener('dispose', () => disposed++)
  planet.dispose()
  assert.equal(disposed, 1)
})
