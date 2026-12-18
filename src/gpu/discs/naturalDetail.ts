/** Most octaves a band-limited fractal sums; the loop stops earlier once an octave falls under the pixel. */
export const NATURAL_DETAIL_OCTAVES = 10

/**
 * Pixel-footprint filtering for the natural disc material (docs/disc-natural.md). Paste after `discNoise`.
 *
 * Every procedural band is weighed against the area one screen pixel covers on the sphere at that fragment, so
 * detail grows continuously with on-screen size instead of switching octave counts. Bands that fall under about
 * two pixels fade to their mean, which keeps the coarse shapes and the average color where they were and leaves
 * no sub-pixel noise to shimmer as the body turns. Lines use exact box-filter coverage. The footprint comes from
 * the analytic sphere projection rather than screen derivatives, so it is the same on every driver, inside
 * branches and in software rasterizers, and it costs nothing per octave beyond one multiply.
 */
export const naturalDetail = `
const int ND_OCTAVES = ${NATURAL_DETAIL_OCTAVES};

const float ND_FINE_GAIN = .6;

// Radians of sphere per screen pixel at this fragment; main sets it before the material runs. It sits between
// the tangential footprint (1/R) and the foreshortened radial one (1/(R z)), leaning radial to calm the limb.
float ndArc = 1.0;
// Body-fixed slope of the cloud deck, for its relief lighting.
vec3 ndCloudSlope = vec3(0.0);
// Standard deviation the last ndFbm or ndFbmD filtered away (in its output units). A threshold on a filtered
// sum widens by it (ndStep), so coverage of land, cloud or zone stays what the full-detail surface averages to.
float ndResidual = 0.0;

// How far a threshold widens per standard deviation of filtered-out detail; calibrated so a disc's mean color
// matches a 4x4 supersampled render of it (tools/perf/disc-detail.ts, bias).
const float ND_SPREAD = .8;

// smoothstep from a to b, widened for the residual so it returns the expected coverage of the unfiltered sum.
float ndStep(float a, float b, float x) {
  float spread = ND_SPREAD * ndResidual;
  return smoothstep(a - spread, b + spread, x);
}

void ndSetFootprint(float radius, float viewZ) {
  ndArc = pow(max(viewZ, .03), -.7) / max(radius, 1.0);
}

// What survives of a band whose lattice cells each span 'cells' of a pixel: all of it at 2.5 pixels a cell or
// more, none at 1.25 (value noise keeps little energy at its lattice frequency, so this is still alias-free).
float ndBand(float cells) { return 1.0 - smoothstep(.5, 1.0, cells); }

// The same for a periodic pattern advancing 'phase' radians per pixel (Nyquist at pi).
float ndWave(float phase) { return 1.0 - smoothstep(1.2, 2.6, phase); }

// A loop bound the compiler keeps as one loop (uBiome is never negative), as cells() does.
int ndLimit(int count) { return count + min(uBiome, 0); }

// Pixel coverage of a line of half-width w at distance d, where one pixel spans px of the same units: crisp when
// resolved, then thinner and fainter rather than broken once the line is under a pixel.
float ndLine(float d, float w, float px) {
  px = max(px, 1e-6);
  return clamp((min(d + .5 * px, w) - max(d - .5 * px, -w)) / px, 0.0, 1.0);
}

// One band-limited noise around zero, (noise - .5) weighed by its band (cells as for ndBand); a GPU skips the
// noise once the band is gone. Kept as an if: a loop here, or around a biome, lets SwiftShader skip masked
// lanes but multiplies the D3D compile time (measured 3 s to 13-46 s).
float ndNoise(vec3 p, float cells) {
  float w = ndBand(cells);
  if (w <= 0.0) return 0.0;
  return w * (noise(p) - .5);
}

// Value noise (the same lattice as noise) with its gradient.
vec4 noiseD(vec3 p) {
  vec3 i = floor(p), x = fract(p);
  vec3 f = x*x*(3.0-2.0*x), df = 6.0*x*(1.0-x);
  float a = hash(i), b = hash(i+vec3(1,0,0)), c = hash(i+vec3(0,1,0)), d = hash(i+vec3(1,1,0));
  float e = hash(i+vec3(0,0,1)), g = hash(i+vec3(1,0,1)), h = hash(i+vec3(0,1,1)), k = hash(i+vec3(1,1,1));
  float k1 = b-a, k2 = c-a, k3 = e-a, k4 = a-b-c+d, k5 = a-c-e+h, k6 = a-b-e+g, k7 = -a+b+c-d+e-g-h+k;
  float v = a + k1*f.x + k2*f.y + k3*f.z + k4*f.x*f.y + k5*f.y*f.z + k6*f.z*f.x + k7*f.x*f.y*f.z;
  return vec4(v, df * vec3(k1 + k4*f.y + k6*f.z + k7*f.y*f.z,
                           k2 + k5*f.z + k4*f.x + k7*f.z*f.x,
                           k3 + k6*f.x + k5*f.y + k7*f.x*f.y));
}

// Band-limited fractal value noise and its gradient in p; unit is noise units per pixel at p. Octave k runs at
// 2.03^k and fades to its mean as its cells near a pixel, up to ND_OCTAVES. The first five octaves halve in
// amplitude and are normalized by the six-octave total, so continents, plains and levels stay where the fixed
// six-octave sum put them; later octaves keep more contrast (ND_FINE_GAIN) so a close view shows structure and
// its relief roughens with each octave instead of going flat.
vec4 ndFbmD(vec3 p, float unit) {
  vec4 sum = vec4(0.0);
  mat3 jacobian = mat3(1.0);
  float amplitude = .5, lost = 0.0;
  int limit = ndLimit(ND_OCTAVES), stop = 0;
  for (int i = 0; i < limit; i++) {
    float w = ndBand(unit);
    if (w <= 0.0) break;
    vec4 v = noiseD(p);
    sum += amplitude * w * vec4(v.x - .5, transpose(jacobian) * v.yzw);
    lost += amplitude * amplitude * (1.0 - w) * (1.0 - w);
    p = warp * p * 2.03 + 5.1;
    jacobian = 2.03 * warp * jacobian;
    unit *= 2.03;
    amplitude *= i < 4 ? .5 : ND_FINE_GAIN;
    stop = i + 1;
  }
  // Value noise has a standard deviation near .185; octaves past the loop add a geometric tail.
  float ratio = stop < 5 ? .25 : ND_FINE_GAIN * ND_FINE_GAIN;
  ndResidual = .185 * sqrt(lost + amplitude * amplitude * (1.0 - pow(ratio, float(limit - stop))) / (1.0 - ratio)) / .984375;
  return vec4(.5, 0.0, 0.0, 0.0) + sum / .984375;
}

// The scalar form, at most 'octaves' octaves and normalized by their total like a fixed sum of that length.
float ndFbm(vec3 p, float unit, int octaves) {
  float sum = 0.0, amplitude = .5, lost = 0.0;
  int limit = ndLimit(octaves), i = 0;
  for (; i < limit; i++) {
    float w = ndBand(unit);
    if (w <= 0.0) break;
    sum += amplitude * w * (noise(p) - .5);
    lost += amplitude * amplitude * (1.0 - w) * (1.0 - w);
    p = warp * p * 2.03 + 5.1;
    unit *= 2.03;
    amplitude *= .5;
  }
  float total = 1.0 - exp2(-float(octaves));
  // Octaves the fixed sum would still have held, when the loop stopped early.
  ndResidual = .185 * sqrt(lost + amplitude * amplitude * (1.0 - exp2(-2.0 * float(limit - i))) * 4.0 / 3.0) / total;
  return .5 + sum / total;
}

// Ridged band-limited noise around its mean (r^2 of the rounded crest averages about .7, measured against a supersampled render), with gradient: crests where the noise crosses one half. Each crest
// is rounded over about two pixels (a softened abs), so its normal turns smoothly instead of flipping inside a
// pixel, and each octave fades a little earlier than plain noise.
vec4 ndRidgeD(vec3 p, float unit, int octaves) {
  vec4 sum = vec4(0.0);
  mat3 jacobian = mat3(1.0);
  float amplitude = .5;
  int limit = ndLimit(octaves);
  for (int i = 0; i < limit; i++) {
    float w = ndBand(1.6 * unit);
    if (w <= 0.0) break;
    vec4 v = noiseD(p);
    float s = 2.0 * v.x - 1.0, round = max(.04, 4.0 * unit);
    float soft = sqrt(s * s + round * round), r = 1.0 - soft + round;
    sum += amplitude * w * vec4(r * r - .70, transpose(jacobian) * (-4.0 * r * s / soft) * v.yzw);
    p = warp * p * 2.07 + 3.3;
    jacobian = 2.07 * warp * jacobian;
    unit *= 2.07;
    amplitude *= .55;
  }
  return sum;
}
`
