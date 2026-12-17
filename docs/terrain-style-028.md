# Terrain styles in Canvas and ThreeCanvas

`PlanetCanvas` and `ThreeCanvas` accept the same `terrainStyle` fields. For example, pass the following style with an elevation grid to use the registered basalt palette and shade bathymetry.

```ts
const terrainStyle = {
  seaLevelM: 0,
  exaggeration: 4,
  palette: 'basalt',
  hillshade: true,
  shadeSea: true,
}
```

Supply a new style object when changing these props. `ThreeCanvas` updates the live surface material for either sphere or quadtree terrain. `hillshadeStyle` can override the direction, bounds and slope mode. `hillshade: false` turns off relief shading, including underwater shading. Remove `terrainStyle` to restore the renderer's defaults.

| Behaviour | CPU Canvas | Three WebGL |
| --- | --- | --- |
| Omitted style | Relief palette and land hillshade | Relief palette with terrain hillshade off |
| `shadeSea` omitted | Land only if hillshade is enabled | Land only if hillshade is enabled |
| `shadeSea: true` with hillshade | `auto` selects TypeScript; explicitly requesting `wasm` throws | Available in GLSL |
| Elevation palette | Registered name or explicit stops | Same, with at most 16 stops |
| Missing terrain sample | Transparent terrain RGBA | Globe base colour |

Both colour elevations relative to `seaLevelM`. Three's `lighting` applies directional globe lighting independently of terrain hillshade. Use `lighting={false}` for comparisons to CPU terrain colours. WebGL uses float32 texture sampling, so exact byte equality is not guaranteed at interpolation and coverage boundaries. The shared terrain style affects the Float32 elevation grid. Imagery, scalar and class overlays use their own compositing contracts.
