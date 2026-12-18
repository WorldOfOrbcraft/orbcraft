# Three planet: measured whole-globe image

`PlanetObject.setSurfaceImage(image)` draws an already decoded whole-globe image (a measured mosaic of a real
body, for example) on the existing GPU surface of a `PlanetObject`. It is the same sphere, the same quadtree
chunks and the same `ShaderMaterial`: no second globe, no second projection. Downloading, preloading and
choosing a resolution or source belong to an adapter layer that hands over a decoded image; this method only
takes that image.

```ts
const image = new Image(); image.src = url; await image.decode()
planet.setSurfaceImage(image)          // HTMLImageElement | HTMLCanvasElement | ImageBitmap
planet.setSurfaceImage(sharper)        // replace: the previous texture is disposed
planet.setSurfaceImage(null)           // clear: back to base colour and terrain palette
planet.surfaceImage                    // the current source, or null
```

`surface.setImage(image)` and `surface.image` do the same on a bare `createSurfaceMaterial()`.

## Image contract

- Equirectangular, exactly 2:1 (`width === 2 * height`); anything else, or a source that has not decoded
  (`naturalWidth` 0) or a closed `ImageBitmap`, throws and leaves the current image in place.
- Pixel centres: column `x` at longitude `−180 + (x + ½)·360/W`, east-positive; row `y` at latitude
  `90 − (y + ½)·180/H`, so the first row is north. Body-fixed planet-local axes as `unitPosition`: X east
  (longitude 90°), Y north, Z the prime meridian.
- sRGB bytes with straight (not premultiplied) alpha. For an `ImageBitmap`, create it with
  `{premultiplyAlpha: 'none', colorSpaceConversion: 'none'}` if the bytes must be used as they are.
- The source is not copied or changed. Keep it alive while it is set (do not `close()` an `ImageBitmap`):
  a restored WebGL context uploads it again from that source.

## Texture

- `flipY` is false for every source kind, and the shader reads row 0 at v = 0. `ImageBitmap` uploads ignore
  `UNPACK_FLIP_Y_WEBGL`, so this is the one setting that is the same for elements, canvases and bitmaps.
- `colorSpace` sRGB: WebGL 2 stores it as `SRGB8_ALPHA8` and decodes to linear before filtering and mipmapping,
  so filtering and composition happen in the linear working space; the output is encoded once, by Three.
- Longitude repeats (`RepeatWrapping`), latitude clamps. Trilinear mipmaps; anisotropic filtering up to 8
  (`SURFACE_IMAGE_ANISOTROPY`, fewer where the device offers fewer), set before the first upload.
- Three uploads it once per renderer (`texStorage2D` + `texSubImage2D` + `generateMipmap`); later frames upload
  nothing. Setting the same source again keeps the texture. Replacing, clearing, `PlanetObject.dispose()` and
  `surface.dispose()` dispose the texture. Images wider than the device's `MAX_TEXTURE_SIZE` are scaled down by
  Three on upload (with a console warning); split sources are the adapter's concern.

## Seam and poles

- Antimeridian: the shader takes longitude derivatives from whichever of two coordinates is continuous there
  (cut at ±180° or at 0°) and samples with `textureGrad`. A plain `texture2D` picks the smallest mip in the
  2 × 2 pixel quads that straddle ±180° and draws a line of the image's average colour.
- Poles: a pixel spans ever more longitude toward a pole. The longitude footprint is capped at 8 times the
  latitude footprint (in texels), so beyond about ±82.8° the mip level follows latitude: the polar rows stay
  sharp in latitude and are undersampled in longitude instead of blurring into the rest of the globe. Bilinear
  filtering does not cross a pole (latitude clamps to the edge row).

## Composition

In the fragment shader, in this order:

1. base colour (`setBaseColor`);
2. terrain palette and hillshade where the terrain grid has values (unchanged);
3. the measured image, `mix(colour, image.rgb, image.a)` in linear light: an opaque image covers 1 and 2,
   transparent pixels let them through;
4. surface layers (`setSurfaceLayers`: imagery, scalar and class overlays) over the image, as before;
5. lighting (`setStyle(…, lighting)`, `setLightDirection`) multiplies the result, as before.

Terrain still displaces the mesh (`setTerrain`, exaggeration), and `surfacePosition`, `surfaceBounds`,
`surfaceRadiusAt` and `sightBlocked` are unaffected: the image changes colour only. Hillshade does not shade the
image (it stays as measured); use lighting for that.

## Measured (tests/browser/surface-image.spec.ts, headless Chromium, ANGLE)

- Canvas, `HTMLImageElement` and `ImageBitmap` of one 256 × 128 gradient: every probed texel centre (both
  hemispheres, 82°–88° of latitude) within 0 sRGB steps; the texel centres beside ±180° within 1/256 in linear
  light (up to 13 sRGB steps near black), the 8-bit sub-texel precision of hardware bilinear weights next to a
  full-range neighbour.
- Antimeridian, 17 × 17 pixels around 180°: largest blue 0 of a red band; the plain `texture2D` control 233.
- Poles, 9 × 9 pixels around ±90°: 0 steps from the polar band colour (92 before the longitude cap).
- 30 frames at different orientations after the first: 0 texture uploads, live texture count unchanged.
- Set, replace, clear, set: +1, +1, 0, +1 live textures; a disposed planet releases its two.
- Lost and restored context: the image uploaded once more (one `generateMipmap`; the other storage call is the empty terrain placeholder), the same pixel before and after.

Not measured: real devices other than this headless Chromium, images at `MAX_TEXTURE_SIZE`, WebGL 1 (Three
0.184 is WebGL 2 only) and the CPU/Canvas map backends, which do not draw this image.

## Directional solar illumination

`planet.setPhotometry('solar')` selects Lambert illumination of the surface in linear RGB. Supply a
body-local direction toward the Sun with `setLightDirection`. The analytic radial normal on a sphere
keeps the terminator smooth even on a coarse mesh. With relief enabled, the shader uses the gradient
of the radial displacement of that mesh. The material integrates the transition over about one pixel
and retains a night-side display floor of 0.002. The original map response remains the default and
`setStyle(seaLevel, exaggeration, false)` bypasses lighting in both modes.

This is display shading. Satellite mosaics can include illumination, shadow, colour enhancement or
radar effects of their own. The shader does not recover intrinsic reflectance, infer missing
observations, cast interbody shadows or model atmospheric scattering.

## Reference figure and picking

For an ellipsoid, set `planet.radiusM` to its longest semiaxis `R`. Call
`planet.setReferenceAxes([a/R, b/R, c/R])` with axes along 0° E, 90° E and north.
The largest ratio must equal 1 and all three must exceed 0.2. Pass `null` to
restore a sphere. Each planetocentric direction intersects that reference
figure. Scaling the sphere along the polar axis would move the latitudes in the
image. The shader evaluates the ellipsoid normal and adds any relief gradient.
Only add heights relative to the selected figure. Applying flattening a second
time through a height layer would distort the surface.

`planet.intersectReference(localRay, hit)` writes the nearest forward intersection
in planet-local coordinates or returns `null`. It ignores relief. For a world ray
first apply the inverse world transform, including any display scale.

## Cloud imagery and rings

`planet.setCloudImage(image)` accepts a second registered image using the same
sampling convention. `setCloudImage(null)` clears only that layer. A grayscale
composite drives a display opacity curve. The sight and lighting rays meet a
shell at 0.0013 reference radii above a spherical surface. Parallax and shade
therefore approximate one representative cloud altitude. The image supplies
neither weather at the selected time nor cloud heights. In the Solar reader,
`cloudLevel` and `cloudImage` are optional by body and share the image cache.

`createPlanetRings(profile)` returns a mesh in its local XY plane with north
along +Z. Match the centre, equator and display scale of the Y-north globe.
Call `castOn(planet)` to pair the ring and the reference figure. Set the
mesh orientation before passing the world-space vector from planet to Sun
to `setSun`. On the globe use **local** coordinates for `setLightDirection`
and the solar photometry mode. One globe can have one ring shadow at a time.
Call `castOn()` before removing that globe and `dispose()` to release the
ring resources. The supplied Saturn profile separates image-derived radial
colour from approximate optical depths. The data source and credit travel
with `saturnRingSource` in the Solar surface subpath.
