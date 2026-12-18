/**
 * Band-limited lava surface within naturalMaterial (docs/disc-magma.md). Values and directions are body-fixed.
 *
 * From orbit: dark basalt crust, a sparse network of open fissures and crusted lava lakes. Closer in, the same
 * surface keeps resolving instead of going flat: rough relief continues the shared terrain spectrum past its last
 * octave, finer generations of cooling joints split the plates, flow units stack in lobes, and each fissure breaks
 * into hot segments separated by cooled crust bridges. Every band is weighed against the pixel footprint, octaves
 * and crack generations sit at fixed body frequencies (only their weights follow the zoom), so detail grows
 * continuously without shimmer. Two flat loops, each with one copy of its search, bound the compile cost.
 */
export const magmaMaterial = `  if (uBiome == 2) {
    float lake = 1.0 - smoothstep(.28 - spread, .33 + spread, h.x);
    vec3 bend = vec3(noise(p * 1.3), noise(p * 1.3 + 7.0), noise(p * 1.3 - 5.0)) - .5;
    mat3 warp2 = warp * warp;
    // A seed-derived phase kept small: fine octaves sample n directly so float precision holds close in.
    vec3 phase = fract(offset * .618) * 17.0;

    // Roughness past the shared sum's last octave (2.03^9 = 586 per unit of p): octaves at 1024 * 2^k, rotated in
    // turn, each with height proportional to its wavelength, so every octave adds the same slope and the crust
    // looks equally rough at every distance. Only the six finest octaves that still span two pixels are summed;
    // the coarsest of them fades out as the next fine one fades in, so the window slides without a step.
    vec4 grit = vec4(0.0); // x: height in units of p; yzw: its gradient in p
    float grain = 0.0;
    float top = -log2(max(1024.0 * unit, 1e-12));
    int kLo = max(0, int(floor(top)) - 5);
    for (int i = 0; i < ndLimit(7); i++) {
      int k = kLo + i;
      float f = 1024.0 * exp2(float(k));
      float w = ndBand(f * unit) * clamp(float(k) - top + 6.0, 0.0, 1.0);
      if (w <= 0.0) break;
      int turn = k % 3;
      mat3 m = turn == 0 ? mat3(1.0) : turn == 1 ? warp : warp2;
      vec4 v = noiseD(m * n * (toSphere * f) + phase + float(k) * vec3(1.7, -3.1, 2.3));
      grit += w * vec4((v.x - .5) / f, transpose(m) * v.yzw);
      grain += w * (v.x - .5);
    }

    // Cooling joints: the orbital plate network (generation 0) and, sliding with the footprint, the three finest
    // generations (each 2.7 times finer) whose plates span 8 to 157 pixels. Their edges are displaced by the
    // relief, so a fissure is ragged at every scale instead of a smooth drawn curve. The cell search is the one
    // cells() runs, flattened with the generations into a single loop: a loop around cells() nests two dynamic
    // loops, which costs D3D about 2 s more to compile (docs/disc-magma.md).
    float joint = 0.0, fineHeat = 0.0, resolved = 0.0, seam0 = 1.0, px0 = 1.5 * 1.05 * unit;
    float open0 = smoothstep(.42, .72, noise(p * 2.2 + 9.0));
    float jTop = log2(1.0 / max(8.0 * 1.05 * unit, 1e-12)) / log2(2.7);
    int jLo = max(1, int(floor(jTop)) - 2), level = 0;
    vec3 at = p * 1.05 + 1.1 * bend;
    vec3 base = floor(at), local = fract(at), id = base;
    float d1 = 8.0, d2 = 8.0, rate = 1.05, size = 1.0, w = 1.0;
    for (int t = 0; t < ndLimit(108); t++) {
      int k = t % 27;
      vec3 o = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0, c = base + o;
      vec3 r = o + .1 + .8 * vec3(hash(c), hash(c + 17.3), hash(c - 31.7)) - local;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id = c; } else if (d < d2) d2 = d;
      if (k < 26) continue;
      // F2 - F1 grows about 1.4 per lattice unit; the relief displaces it, more for the finer joints.
      float seam = sqrt(d2) - sqrt(d1) + 1.5 * rate * ((level == 0 ? .35 : .8) * grit.x);
      float px = 1.5 * rate * unit;
      if (level == 0) {
        seam0 = seam + .1 * (h.x - .5);
      } else {
        // Fine joints are cooled grooves everywhere; they glow only where the crust is still thin (see below).
        // Many never opened, so plates merge into irregular slabs instead of tiling the ground, and about half
        // of each open joint has sealed: glowing stretches end where the crust has welded over.
        float state = noise(at * .6 + 11.0);
        float line = w * smoothstep(.3, .52, state) * ndLine(seam, .012 + .016 * hash(id), px);
        joint = max(joint, line);
        resolved = max(resolved, smoothstep(8.0, 21.6, size));
        fineHeat = max(fineHeat, line * smoothstep(.5, .66, state) * (.55 + .45 * hash(id + 2.0)));
      }
      // The next generation, or stop once its plates are under eight pixels.
      level++;
      int j = jLo + level - 1;
      rate = 1.05 * pow(2.7, float(j));
      size = 1.0 / (rate * unit);
      if (level > 3 || size < 8.0) break;
      w = smoothstep(8.0, 21.6, size) * (1.0 - smoothstep(58.0, 157.0, size));
      int turn = j % 3;
      mat3 m = turn == 0 ? mat3(1.0) : turn == 1 ? warp : warp2;
      at = m * n * (toSphere * rate) + phase + float(j) * vec3(5.3, 1.9, -7.7);
      // Bend the finer joints so their edges curve and kink like cooling cracks rather than straight cell walls.
      at += .5 * vec3(noise(at * .7 + 4.0) - .5, noise(at * .7 - 9.0) - .5, 0.0);
      base = floor(at);
      local = fract(at);
      d1 = 8.0;
      d2 = 8.0;
    }

    // Open fissures: a narrow incandescent core, interrupted by cooled bridges along its length (they fade to
    // their mean once shorter than a few pixels), hotter and cooler stretches, and a thin crust zone either side.
    float crackWidth = .006 + .014 * noise(p * 4.0);
    float core = ndLine(seam0, crackWidth, px0) * open0;
    // A fissure many pixels wide is a channel: crusted slabs between glowing joints, brightest along its torn
    // margins, rather than one uniformly incandescent band.
    float wide = smoothstep(4.0, 16.0, crackWidth / px0);
    float margin = ndLine(seam0 - crackWidth, .1 * crackWidth, px0) * open0 * wide;
    float bridgeBand = ndBand(7.0 * unit);
    float bridges = mix(.62, smoothstep(.34, .58, noise(p * 7.0 + 2.0) + .6 * grain), bridgeBand);
    float temper = .55 + .45 * noise(p * 3.1 - 4.0) + .25 * grain;
    // The thin-crust zone wanders in width along the fissure, so it reads as torn ground, not a drawn band.
    float zoneWidth = crackWidth * (3.0 + 3.0 * noise(p * 37.0 + 1.0)) * (1.0 + .6 * grain);
    float zone = ndLine(seam0, zoneWidth, px0) * open0;
    // Lakes skinned with floating crust. From orbit the skin averages to a mottled glow; once the joints resolve,
    // dark plates drift between thin incandescent seams, with a few open patches where the skin has torn.
    float skinField = .5 + ndNoise(p * 5.0 - 2.0, 5.0 * unit) + .6 * ndNoise(p * 13.0, 13.0 * unit);
    float skin = smoothstep(.35, .65, skinField);
    float torn = smoothstep(.12, .02, skinField) * ndBand(13.0 * unit);
    float lakeHeat = lake * mix(mix(.62, .1, skin), .035 + .95 * fineHeat + .7 * torn, resolved);
    float channel = mix(1.0, .03 + .95 * fineHeat + .5 * torn, wide);
    float heat = max(max(core * bridges * clamp(temper, .2, 1.0) * channel, lakeHeat),
                     max(zone * (.012 * (1.0 + grain) + .55 * fineHeat), margin * bridges))
      * (.65 + .35 * (.5 + ndNoise(p * 6.0 + 3.0, 6.0 * unit)));
    heat = clamp(heat, 0.0, 1.0);
    float ember = .92 + .08 * sin(clock * 1.1 + h.x * 30.0) * ndWave(30.0 * length(h.yzw) * unit);

    // Flow units: lobes stacked by the terrain level, each a slightly different crust, with a low front. Their
    // boundaries are box-filtered over the pixel and fade to the mean tone once they crowd under a pixel.
    float strata = 36.0 * h.x + 6.0 * bend.x;
    float edgePx = max(36.0 * length(h.yzw) * unit, 1e-5);
    float layer = floor(strata), within = strata - layer;
    float toneHere = hash(vec3(layer, 7.1, phase.x)), toneNext = hash(vec3(layer + 1.0, 7.1, phase.x));
    float tonePrev = hash(vec3(layer - 1.0, 7.1, phase.x));
    float wn = clamp((within - 1.0) / edgePx + .5, 0.0, 1.0), wp = clamp(.5 - within / edgePx, 0.0, 1.0);
    float tone = mix(toneHere * (1.0 - wn - wp) + toneNext * wn + tonePrev * wp, .5, smoothstep(.25, .9, edgePx));
    float front = exp(-pow((1.0 - within) / .07, 2.0)) * (1.0 - smoothstep(.02, .06, edgePx));

    float ropes = .5 * (.5 + ndNoise(p * 12.0, 12.0 * unit))
      + .25 * ndNoise(vec3(p.x * 31.0, p.y * 70.0, p.z * 31.0) + 3.0 * h.x, 70.0 * unit);
    // Weathered basalt photographs dark grey-brown (linear albedo near .05), not black: sunlit relief must read.
    vec3 basalt = mix(vec3(.25,.23,.21), saturation(uShadow, .35) * .6, .35);
    vec3 crust = mix(basalt, saturation(uColor, .3) * .42, .3 * smoothstep(.35, .75, h.x)) * (.75 + .5 * ropes);
    crust *= .82 + .36 * tone;
    // Granular texture and cavity shading from the fine relief: pits and joint grooves are darker.
    float cavity = clamp(.5 - 1.6 * grain, 0.0, 1.0);
    crust *= (1.0 + .14 * grain) * (1.0 - .15 * cavity * cavity) * (1.0 - .45 * joint);
    // Fresh, still-warm glassy crust around the open fissures is darker and redder than old crust.
    float fresh = clamp(zone + .5 * lake, 0.0, 1.0);
    crust = mix(crust, vec3(.11,.075,.06) * (1.0 + .4 * grain), .6 * fresh);

    vec3 lobe = h.yzw / max(length(h.yzw), 1e-4);
    slope = toSphere * (.045 * h.yzw) * (1.0 - heat) + (.45 * grit.yzw + .25 * front * lobe) * (1.0 - .8 * heat);
    glow = .78 * heat * ember;
    spec = mix(.06, .14, fresh);
    rough = mix(.55, .32, fresh);
    result = mix(crust, crust * .35, heat);
  }`
