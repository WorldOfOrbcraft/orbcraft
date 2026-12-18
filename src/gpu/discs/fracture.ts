// A compressed front travels across a curved shell and breaks it into Voronoi plates with real thickness: each plate
// tilts as it lifts and takes the sunlight at its own angle, its broken rim is scorched, and the opened joint shows a
// dark wall whose sunward side is lit and whose deep cut still glows a dull blackbody red-orange while it cools. Ice
// breaks cold (blue-grey cut faces, no incandescence). Pulverised rock fills the opened joints as dense, unevenly lit
// dust instead of clean cut-outs of the sky. The terminator, strokes and observed surface image are already part of
// the premultiplied base; nothing here may exceed its alpha.
import {FRACTURE_FRONT} from '../../simulation/fractureFront'
export const fractureShader = `
uniform vec4 uFracture; // direction in view space and normalized simulation progress, 0 off
uniform float uFractureEnds; // 2: the shell also opens from the antipode of uFracture.xyz (a tidal tear), else 1
// Dull blackbody ramp for still-hot rock, 0 cold .. 1 yellow-orange; never white.
vec3 ocEmber(float h) {
  return vec3(.85,.2,.04)*smoothstep(0.,.45,h) + vec3(.15,.38,.12)*smoothstep(.4,1.,h);
}
vec4 ocBreakShell(vec4 base, vec2 p, bool plasma) {
  float t = uFracture.w;
  if (t <= 0.) return base;
  float r2 = ocFigureR2 >= 0. ? ocFigureR2 : dot(p,p);
  if (r2>1.) return base*(1.-smoothstep(.01,.3,t));
  vec3 v = ocShellPoint(r2);
  // A tear opens from both ends of its axis: each point follows the nearer end, so the two fronts meet at the
  // plane through the centre, where |v - d| = |v + d|.
  vec3 hitDir = uFractureEnds > 1.5 && dot(v,uFracture.xyz) < 0. ? -uFracture.xyz : uFracture.xyz;
  float distanceFromHit = length(v-hitDir);
  float local = t*${FRACTURE_FRONT.toFixed(3)} - distanceFromHit;
  if(local < -.2) return base;
  vec3 jitter = vec3(uState.x*.037, uState.x*.03, 2.1);
  // Hold the shear texture in world space through a camera orbit. Rays on
  // opposite sides of an off-centre disc should see the same fracture front.
  vec3 rock = ocWorld(v);
  float rough = noise(rock*13.+jitter) - .5;
  float fine = noise(rock*137.+jitter*1.7)-.5;
  float grain = noise(rock*397.+jitter*.72)-.5;
  float wave = local - .27*rough - .08*fine;
  float age = max(wave,0.);
  float shock = smoothstep(-.04,.16,wave);
  float focus = exp(-distanceFromHit*1.95);
  float eddy = noise(rock*39.+jitter)-.5;
  // Gas and plasma shear in filaments. A solid plate pattern would impose
  // straight cut walls and a crust on a body that has neither.
  if (uBiome==6 || plasma) {
    vec3 n = ocWorld(hitDir);
    float wisps = noise((rock-n*age*.14)*19. + cross(n,rock)*31. + jitter + eddy*.92);
    float density = clamp(.51+.42*rough+.52*(wisps-.5)+.26*eddy+.22*fine,0.,1.);
    float clear = smoothstep(.07,1.2,wave-.74*(density-.48))*shock;
    float light = (plasma ? .9 : .36)*shock*exp(-age*1.9)*(.12+.88*focus);
    vec3 lit = mix(base.rgb,base.rgb*(.61+.72*density),shock);
    lit += (base.a-lit)*light*mix(vec3(1.,.52,.17),vec3(1.,.92,.72),density);
    return vec4(clamp(lit,vec3(0.),vec3(base.a)),base.a)*(1.-clear);
  }
  // Plates are cells of a 3D lattice cut by the sphere, so they have the same statistics in every direction. A map
  // about the contact point would stretch them into concentric bands toward the antipode.
  float proximity = uLens.z>0. ? 1.-smoothstep(1.05,1.62,length(uSphere)) : 0.;
  // More closely spaced, crushed fragments near the contact, with independent
  // displacements to keep the torn edges irregular.
  vec3 cell = rock * (3.55+4.8/(1.+distanceFromHit*2.4)+7.*proximity);
  cell += vec3(.54*rough+.20*eddy,.41*eddy-.31*rough,.23*rough-.37*eddy)+jitter;
  vec3 grid = floor(cell), shift = fract(cell);
  float d1=8.,d2=8.,key=0.,turn=0.;
  vec3 v1=vec3(0.), v2=vec3(1.);
  for (int l=-1; l<=1; ++l) for (int j=-1; j<=1; ++j) for(int i=-1; i<=1; ++i) {
    vec3 k=vec3(float(i),float(j),float(l));
    vec3 addr=grid+k+vec3(0.,0.,18.);
    vec3 q=k+.12+.76*vec3(hash(addr),hash(addr+9.51),hash(addr+15.27))-shift;
    float d=dot(q,q);
    if(d<d1){ d2=d1; d1=d; key=hash(addr+27.); turn=hash(addr+41.); v2=v1;v1=q;}
    else if(d<d2){d2=d;v2=q;}
  }
  float border = sqrt(d2) - sqrt(d1) + .105*fine + .034*grain;
  float open = smoothstep(.075,1.19,wave+.16*rough);
  float joint = border - open*(.56+.59*key+.23*eddy);
  float attack = shock;
  bool cold = uBiome == 1;
  // Solid coverage (wall and top) and the top face; the wall band widens as the plates part and tilt.
  // A plate lifts along its normal, so only the wall on the side away from the lift faces the eye; the other
  // rims break straight from the top face into the gap. A wall all round would read as a drawn outline.
  vec3 outDir = v2-v1;
  outDir -= rock*dot(outDir,rock);
  vec3 side = ocView(normalize(outDir+vec3(.0001)));
  vec2 across = normalize(side.xy+vec2(.0001));
  vec2 lift = v.xy/max(length(v.xy),1.e-3);
  float facing = smoothstep(-.15,.55,-dot(across,lift)+.25*rough);
  float wallWidth = .012 + (.21+.12*proximity)*open*facing;
  // Hairline cracks first; a joint only gapes as the plates part.
  float edge = smoothstep(-.015-.045*open,.015+.04*open,joint);
  float face = smoothstep(0.,wallWidth,joint);
  float plated = edge * (1.-smoothstep(.61+key*.43,.94+key*.43,wave));
  // Each plate tilts as it lifts, so its top takes the sun at its own angle: some turn dark, a few catch light.
  vec3 tilt = normalize(v + (.1+.6*open)*vec3(key-.5, turn-.5, .5*(key+turn)-.5));
  float sunNow = .2+.8*max(0.,dot(v,uLight)), sunTilt = .2+.8*max(0.,dot(tilt,uLight));
  // Across the plate the tilt reads as a slope: one side toward the light, the other falling into shade.
  vec3 lean = vec3(key-.5,turn-.5,.5*(key+turn)-.5)*2.;
  float slope = clamp(1.+(.7+.9*proximity)*open*dot(-v1,lean),.3,1.25);
  vec3 top = base.rgb * mix(1.,clamp(sunTilt/sunNow,.3,1.3)*slope,attack);
  // Soot and scorch along each broken rim, grainy rather than a clean stroke.
  float scorch = attack*(1.-smoothstep(wallWidth,wallWidth+.015+(.06+.05*rough)*open,joint))*(.55+.45*noise(v*61.+jitter));
  top *= 1.-(cold ? .3 : .62)*scorch;
  // A soft dust lift and compression darkening just behind the front, never a bright ring.
  top *= 1.-.18*exp(-abs(wave-.05)*12.)*attack;
  vec3 dustColor = (cold ? vec3(.58,.64,.7) : mix(uColor,vec3(.3,.26,.23),.6))*(.3+.6*max(0.,dot(v,uLight)));
  // Lifted plates near the eye are coated by the pulverised layer, so they do not read as clean paper cut-outs.
  top = mix(top, dustColor*base.a*(.7+.5*fine), attack*open*(.18+.4*proximity)*(.6+.4*grain));
  // The broken wall: its sunward side lit, the rest dark; rough, banded rock rather than a flat fill.
  vec2 sunDir = uLight.xy/max(length(uLight.xy),1.e-4);
  float sideLit = max(0.,dot(across,sunDir))*smoothstep(-.2,.4,uLight.z+.3);
  vec3 dark = cold ? vec3(.13,.17,.22) : vec3(.07,.058,.052);
  vec3 cut = cold ? vec3(.46,.56,.64) : mix(uColor,vec3(.34,.28,.24),.55);
  float strata = .82+.36*noise(vec3(joint*90.,v.z*40.,key*7.)+jitter);
  vec3 wall = mix(dark, cut, .05+.4*sideLit) * strata * (1.+.3*rough+.18*grain) * base.a;
  // Deep in the cut the rock still glows, a dull ember that cools with time since the front passed.
  float inner = 1.-face;
  float cool = exp(-age*1.85);
  // The shock heats a patch of fractured rock, fading away from the
  // contact. Its light reaches projecting ridges but skips cold ice.
  float heat = cool*(.14+.86*focus);
  float melt = clamp(.68+.59*eddy+.41*rough+.53*fine+.26*grain,0.,1.);
  vec3 hot = cold ? vec3(0.) : ocEmber(melt*cool)*(.2+.8*melt)*heat;
  vec3 shell = mix(wall, top, face);
  shell += (base.a-shell)*hot*min(1.,.26+.83*inner+.28*open);
  vec3 crust = mix(base.rgb, shell, attack);
  float coverage = mix(1.,plated,attack);
  if (uLens.z>0.) {
    // At a ground-level camera an edge-on plate subtends less than one pixel.
    // Disperse it as the cracks separate, before it degenerates into streaks.
    coverage *= 1.-proximity*smoothstep(.15,.69,wave)*(1.-smoothstep(.02,.28,dot(v,ocEye)));
  }
  vec4 solid = vec4(min(crust,vec3(base.a)),base.a)*coverage;
  // The first openings expose an optically thick interior, not empty
  // space. As the debris separates, a patchy veil persists at the limb.
  float clump = smoothstep(.06,.92,noise(rock*23.+jitter*1.3)+.52*rough+.31*eddy+.21*fine);
  float fill = 1.-smoothstep(.24,.91+.42*clump,age);
  float vapor = cold || uBiome==0 ? 1. : .34;
  float back = (.25+.75*clump)*fill;
  vec3 minerals = mix(vec3(.25,.185,.153),vec3(.33,.39,.46),vapor);
  vec3 below = mix(dustColor,minerals,.65)*(.26+.56*clump+.31*fine);
  below += (1.-below)*hot*(.38+.62*clump);
  float opaque = mix(back,1.,1.-smoothstep(.27,.64,age));
  float fog = attack*smoothstep(.02,.53,age)*fill*(.22+.57*clump)*(.51+.49*vapor);
  float a = base.a*(coverage+(1.-coverage)*opaque);
  vec3 column = solid.rgb+below*((1.-coverage)*opaque*base.a);
  vec3 loft = minerals*(.45+.51*clump+.23*fine)+hot*.53;
  return vec4(clamp(mix(column,loft*a,fog),vec3(0.),vec3(a)),a);
}
`
