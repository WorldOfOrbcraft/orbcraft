# Import an Orbcraft planet into Unity

This export is on the development branch and is not published. The commands below run from a source checkout. See [headless use](headless-agent.md) for the four operations and the seven presets.

## Fastest headless path

After `rtk bun run build:agent`, one request writes the package. `prop` is a 128-segment small prop whose default longest axis is 2 m.

```sh
echo '{"preset":"prop","name":"prop-unity","out":["unity"],"options":{"diameterM":2}}' | rtk proxy node artifacts/agent/scripts/agent.mjs eval --dir ./outputs
```

The result is `outputs/prop-unity/planet-unity.unitypackage` plus `manifest.json` with the SHA-256. `diameterM` accepts 0.01 to 10000 and applies only to `unity` and `unreal`. Export video in a separate `export` with its own `name`, so a missing FFmpeg cannot remove the package: one export is all-or-nothing and a failed format deletes the files already written.

## Import

1. In a Unity project that uses the Built-in Render Pipeline, choose **Assets → Import Package → Custom Package**.
2. Select `planet-unity.unitypackage` and import all six assets.
3. Drag `Assets/Orbcraft/Planet-…/Planet.prefab` from the Project window into the scene. The prefab has a Mesh Filter and a Mesh Renderer with the surface material assigned.

The mesh is a static, UV-mapped Unity asset with the body-fixed origin as its pivot. At transform scale 1, its longest axis in Unity units equals the requested diameter in metres. Y points north, +Z is the prime meridian, and −X is east at the prime meridian. The mesh includes tangents, and the UVs address the centres of the source texels.

The material uses Unity Standard (metallic workflow). Albedo imports as sRGB and the normal map as a tangent-space normal map. The linear packed texture supplies metallic in R, illustrative ambient occlusion in G, and smoothness in A. The prefab uses opaque shading, including where albedo alpha identifies missing elevation.

The package targets the Built-in Render Pipeline. In URP, assign a URP Lit material to the prefab renderer and use the imported albedo, normal, and packed texture. Assign the packed texture to both Metallic and Occlusion, and select Metallic Alpha for smoothness. Unity documents the same channel layout for URP Lit. [Unity channel-packed texture manual](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/shaders-in-universalrp-channel-packed-texture.html)

## Verification status (2026-12-17)

- Scripted: `tests/unit/agent-unity.spec.ts` passes. It reads back the archive and the asset references. A source-session export with `diameterM: 1.5` succeeded with six assets, a 49 × 25 texture grid at 48 segments and a longest axis of 1.5 m.
- Not verified in an editor: local batch launches of Unity 6000.4.4f1 and 2022.3.62f3 reached the licence check and exited before import, so editor import, the Built-in material, normal-map handling and rendering have not been observed. Treat the axis, scale and shader notes above as the intended contract, not as engine-confirmed behaviour.
- The Blender 5.3.1 read-back trial concerned the glTF files (`animated`, `pbr`) and says nothing about this package.
