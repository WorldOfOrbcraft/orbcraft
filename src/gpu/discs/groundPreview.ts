/**
 * Keep a single height field, coastline and water palette while procedural detail links.
 * Each program receives the same GLSL text, including the derivative and footprint filter.
 * The preview omits secondary searches such as crater sites and crystal facets.
 */
export const terrainStart = `/**
 * Display-space albedo, the body-fixed relief slope, specular weight and roughness, emission, water and cloud
 * cover. Colors keep the disc's palette with natural saturation. Every band is filtered against the pixel
 * footprint ndArc, so detail grows continuously with on-screen size and fades to its mean before it aliases.
 */
vec3 naturalMaterial(vec3 n, vec3 cloudAt, float clock, out vec3 slope, out float spec, out float rough,
                     out float glow, out float water, out float cloud) {
  float scale = uState.w;
  vec3 offset = vec3(uState.x) * vec3(.021,.031,.017);
  float detail = clamp((uDisc.z / max(1.0, scale) - 20.0) / 42.0, 0.0, 2.0);
  float toSphere = 3.3 * scale;
  float unit = toSphere * ndArc; // noise units per screen pixel here
  vec3 p = n * toSphere + offset;
  float lat = n.y;
  slope = vec3(0.0);
  spec = .03;
  rough = .8;
  glow = 0.0;
  water = 0.0;
  cloud = 0.0;
  ndCloudSlope = vec3(0.0);
  // One terrain sum serves every solid biome: a single inlined loop keeps the compile small. Oceans and forests
  // warp it first. spread is the filtered-out detail that widens thresholds on it.
  bool terran = uBiome == 0 || uBiome == 3;
  vec3 q = p;
  if (terran) q += .55 * vec3(noise(p * .8 + 3.1), noise(p * .8 - 7.7), noise(p * .8 + 12.9)) - .27;
  vec4 h = vec4(.5, 0.0, 0.0, 0.0);
  float spread = 0.0;
  if (uBiome != 6) {
    h = ndFbmD(q, unit);
    spread = ND_SPREAD * ndResidual;
  }
  // A broader second sum (gas turbulence, ice tone, crystal bodies, dark plains), from one call site as well.
  float broad = .5, broadSpread = 0.0;
  if (!terran && uBiome != 2) {
    bool gas = uBiome == 6;
    float rate = gas ? 2.2 * scale : uBiome == 1 ? .7 * toSphere : uBiome == 7 ? .8 * toSphere : .55 * toSphere;
    vec3 at = gas ? (n * (2.2 * scale) + offset) * vec3(1.0, 3.2, 1.0) + 2.0
      : p * (rate / toSphere) + (uBiome == 1 ? 9.0 : uBiome == 7 ? 3.0 : 21.0);
    broad = ndFbm(at, rate * ndArc * (gas ? 3.2 : 1.0), uBiome == 6 || uBiome == 7 ? 4 : 3);
    broadSpread = ND_SPREAD * ndResidual;
  }`

export const terrainElevation = `  float elevation = h.x - (uBiome == 0 ? .535 : .455);
  bool sea = terran && elevation < 0.0;`

export const oceanPalette = `    float elev = elevation;
    // The coast blends over one pixel of elevation change and the detail filtered out, so it is smooth when
    // small, fractal close up, and covers as much land at every size.
    float rise = length(h.yzw) * unit;
    float coast = length(vec2(clamp(.6 * rise, .0008, .04), spread));
    water = 1.0 - smoothstep(-coast, coast, elev);
    // Open ocean photographs dark (linear albedo near .05) and only a little blue; turquoise stays on the thin
    // shelves. The palette keeps the hue, the depth ramp keeps it from reading as a flat painted fill.
    float depth = smoothstep(0.0, .06, -elev);
    vec3 shallow = uBiome == 0 ? saturation(mix(uColor, uAccent, .22), .7) * .82 : mix(uColor * .5, vec3(.10,.30,.34), .6);
    vec3 deep = uBiome == 0 ? saturation(mix(uShadow, uColor, .3), .75) * .42 : mix(uShadow * .42, vec3(.03,.10,.14), .6);
    vec3 ocean = mix(shallow, deep, sqrt(depth)) * (.92 + .16 * smoothstep(.0, .25, -elev - .02));
    // Surf along the shore once its band is a few pixels wide.
    float surfWidth = .0035 / max(rise, 1e-6);
    ocean = mix(ocean, vec3(.80,.86,.88), (1.0 - smoothstep(coast, .0035 + coast, -elev)) * smoothstep(1.0, 3.0, surfWidth) * .45);

    float moisture = noise(p * 1.1 + 41.0) + .30 * (1.0 - smoothstep(.10, .35, abs(lat)))
      - .22 * smoothstep(.18, .30, abs(lat)) * (1.0 - smoothstep(.42, .55, abs(lat)));
    // Land as orbital photographs show it: muted olive canopy, ochre and khaki drylands, brown-grey rock.
    vec3 lush = uBiome == 0 ? saturation(uAccent * vec3(.40,.50,.28), .6) : saturation(uColor, .62) * .64;
    vec3 dry = uBiome == 0 ? vec3(.52,.45,.33) : mix(saturation(uColor, .5), vec3(.50,.45,.31), .55);
    vec3 rock = mix(vec3(.38,.35,.32), uShadow, .25);
    float highland = smoothstep(.05 - spread, .16 + spread, elev);`

export const icePalette = `    vec3 stain = mix(uShadow, vec3(.50,.36,.25), .45);
    vec3 col = mix(uColor, uAccent, .1 + .6 * smoothstep(.32 - spread, .72 + spread, h.x));
    float chaos = smoothstep(.52 - broadSpread, .74 + broadSpread, broad);
    col = mix(col, mix(stain, uColor, .55), chaos * .55);`

// Inverse flow advects the belts themselves. The broad colour gradient alone
// cannot resolve the first few pixels of motion while a full program links.
export const gasMaterial = `    // Zonal bands of uneven width, sheared eddies along them and one long-lived oval storm.
    // Latitude is warped by the eddies rather than the color, so belts keep soft, continuous gradients and the
    // turbulence shows as wavy, sheared edges, the way Jupiter and Saturn photograph, not as streaked bars.
    float turbulence = broad;
    vec3 e = vec3(n.x, n.y * 4.0, n.z) * (4.0 * scale) + offset + 1.6 * vec3(turbulence);
    float eddyUnit = 4.0 * scale * ndArc * 4.0;
    float eddy = ndFbm(e, eddyUnit, 8);
    float y = lat + .035 * (turbulence - .5) + .022 * (eddy - .5);
    float bandRate = 5.2 + 1.4 * scale, bandUnit = bandRate * ndArc;
    float b = y * bandRate;
    float bands = .62 * noise(vec3(b, offset.x, .5))
      + .38 * (.5 + ndNoise(vec3(b * 2.7, offset.y, 3.5), 2.7 * bandUnit));
    float zoneSpread = ND_SPREAD * length(vec2(.28 * ndResidual, .38 * .185 * (1.0 - ndBand(2.7 * bandUnit))));
    // Close up: fine zonal striations sheared by the eddies, and festoon filaments stretched along the flow.
    float near = ndBand(14.0 * scale * ndArc * 3.0);
    float fine = ndNoise(vec3(b * 9.0 + 2.2 * eddy, offset.z, 7.5), 9.0 * bandUnit)
      + .6 * ndNoise(vec3(b * 23.0 + 5.0 * eddy, offset.x, 11.5), 23.0 * bandUnit);
    float festoon = 0.0;
    if (near > 0.0) {
      vec3 f = vec3(n.x, n.y * 5.0, n.z) * (14.0 * scale) + offset + vec3(2.4 * eddy, turbulence, 2.4 * eddy);
      festoon = near * 2.6 * (ndFbm(f, 14.0 * scale * ndArc * 5.0, 6) - .5);
      fine += festoon;
    }
    float zone = smoothstep(.34 - zoneSpread, .66 + zoneSpread, bands + .1 * (eddy - .5) + .06 * fine);
    // Shear is strongest where a belt meets a zone; mottling there, calm band interiors elsewhere.
    float shear = 1.0 - abs(2.0 * zone - 1.0);
    float stormLat = (fract(uState.x * .0131) - .5) * .9, stormLon = uState.x * .37;
    vec3 stormAt = vec3(cos(stormLat) * sin(stormLon), sin(stormLat), cos(stormLat) * cos(stormLon));
    float oval = length((n - stormAt) * vec3(1.0, 1.9, 1.0));
    float storm = 1.0 - smoothstep(.07, .15, oval + .03 * (eddy - .5));
    float stormRim = smoothstep(.10, .15, oval) * (1.0 - smoothstep(.15, .21, oval));
    vec3 belt = mix(uShadow, uColor, .68);
    vec3 col = mix(belt, mix(uColor, uAccent, .5), zone)
      * (1.0 + (.05 + .12 * shear) * (eddy - .5) * 2.0 + (.04 + .08 * shear) * fine + (.12 + .1 * shear) * festoon);
    if (oval < .24) {
      // Spiral arms inside the storm, faded where they wind tighter than the pixels can show.
      vec3 e1 = normalize(cross(vec3(0.0, 1.0, 0.0), stormAt)), e2 = cross(stormAt, e1);
      vec2 s = vec2(dot(n, e1), 1.9 * dot(n, e2));
      float sr = max(length(s), .004);
      float arm = sin(2.0 * atan(s.y, s.x) + 9.0 * log(sr) + 5.0 * eddy);
      float armWeight = ndWave(11.0 * ndArc / sr) * (1.0 - smoothstep(.09, .16, oval));
      col *= 1.0 + .11 * arm * armWeight;
    }
    col = mix(col, mix(uColor, uShadow, .25) * 1.08, storm * .8);
    col *= 1.0 - .18 * stormRim;
    col = mix(col, mix(uShadow, uColor, .45), smoothstep(.62, .95, abs(lat)) * .55);
    spec = .015;
    rough = .9;
    result = saturation(col, .74);`

export const previewGround = `${terrainStart}
${terrainElevation}
  slope = .03 * toSphere * h.yzw;
  if (terran) {
${oceanPalette}
    vec3 land = mix(mix(dry, lush, smoothstep(.38, .62, moisture)), rock, highland * .7);
    float snow = smoothstep(.80, .90, abs(lat) + .22 * highland + .08 * (noise(p * 4.0) - .5));
    slope *= 1.0 - water;
    water *= 1.0 - snow;
    spec = mix(.03, 1.0, water);
    rough = mix(.75, .16, water);
    return mix(mix(land, ocean, water), vec3(.90,.94,.97), snow);
  }
  if (uBiome == 6) {
    vec3 result;
${gasMaterial}
    return result;
  }
  if (uBiome == 1) {
${icePalette}
    return saturation(col, .72) * .93;
  }
  if (uBiome == 7) {
    vec3 col = mix(uShadow, uColor, .38 + .5 * smoothstep(.3, .7, broad) + .25 * (h.x - .5));
    spec = .35;
    rough = .38;
    return saturation(col, .42);
  }
  if (uBiome == 2) {
    // Pools occupy the same basins. Fine crust, vents and joints arrive with the hot material.
    float lake = 1.0 - smoothstep(.28 - spread, .33 + spread, h.x);
    glow = .36 * lake;
    return mix(vec3(.25,.23,.21), saturation(uShadow, .35) * .6, .35) * (1. - .45 * lake);
  }
  float maria = smoothstep(.46 - broadSpread, .62 + broadSpread, broad);
  vec3 col = mix(uShadow, uColor, .4 + .75 * h.x);
  float tint = uBiome == 4 ? .12 + .35 * smoothstep(.45, .7, h.x) : .18 * smoothstep(.5, .75, h.x);
  col = mix(col, uAccent, tint);
  return saturation(mix(col, uShadow * .9, maria * (uBiome == 4 ? .3 : .45)), .75);
}`
