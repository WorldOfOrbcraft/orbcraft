import {globeSampler} from './globeSampler'

// An independently illuminated, body-fixed cloud sheet. All three arguments
// are in the same local frame. The display shell height (0.13% of the
// reference radius) and the luminance-to-opacity transfer are illustrative.
// Never turn a brightness composite into an elevation or a weather reading.
export const CLOUD_HEIGHT_RATIO = .0013
export const cloudImageGLSL = /* @__PURE__ */ cloudImageSource()
// 0.46: a function called once, so that a bundler can drop the text when nothing uses it.
function cloudImageSource() {
  return `
${globeSampler('cloudImage')}
vec3 ocCloudRay(vec3 n, vec3 ray) {
  // Intersection with a concentric shell, using the stable positive root.
  // Clamp slightly below the horizon to avoid sampling the opposite hemisphere.
  float mu = max(0., dot(n,ray));
  const float h2 = ${CLOUD_HEIGHT_RATIO}*(2.+${CLOUD_HEIGHT_RATIO});
  return normalize(n + ray*(h2/(sqrt(mu*mu+h2)+mu)));
}
float ocCloudCover(vec3 at) {
  vec4 sampleColor=cloudImageSample(at);
  float brightness=sqrt(max(dot(sampleColor.rgb,vec3(.2126,.7152,.0722)),0.));
  return sampleColor.a*smoothstep(.055,1.,brightness);
}
vec3 ocCloudFilmLayer(vec3 ground, vec3 n, vec3 eye, vec3 sun, out float transmission) {
  vec3 cap=ocCloudRay(n,eye);
  float cloud=ocCloudCover(cap);
  float shadow=ocCloudCover(ocCloudRay(n,sun));
  float low=smoothstep(-.065,.05,dot(n,sun));
  float day=dot(cap,sun);
  float radiance=(.075+.93*max(day,0.))*smoothstep(-.062,.043,day);
  vec3 lit=mix(vec3(1.,.69,.48),vec3(1.,.99,.98),smoothstep(-.02,.16,day))*radiance;
  // A longer slant path broadens thin clouds at grazing incidence.
  float veil=cloud*(1.+.54*(1.-cloud)*(1.-max(0.,dot(n,eye))));
  transmission=1.-veil;
  return mix(ground*(1.-.54*low*shadow),lit+vec3(.001,.0013,.002),veil);
}
vec3 ocCloudFilm(vec3 ground, vec3 n, vec3 eye, vec3 sun) {
  float transmission;
  return ocCloudFilmLayer(ground,n,eye,sun,transmission);
}
`
}
