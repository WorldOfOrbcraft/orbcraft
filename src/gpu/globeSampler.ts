// All atlas layers use the same registration and polar footprint.
// Generate distinct sampler names so a material can omit a layer entirely.
export const SURFACE_IMAGE_ANISOTROPY = 8

/**
 * Define this before the first `globeSampler` to supply the footprint yourself: every `<slot>Sample(n)` then reads
 * the body-fixed change of the sample direction per screen pixel from `ocGlobeDx`/`ocGlobeDy` and takes no screen
 * derivatives. Without it the sampler differentiates `n` and must run in quad-uniform control flow.
 */
export const GLOBE_EXPLICIT_FOOTPRINT = '#define OC_GLOBE_EXPLICIT 1\n'

// Equirectangular gradients come from the direction's differentials, not from dFdx(uv), so they hold across the
// longitude seam with no wrap test, stay finite at the poles and need no derivative of the atan itself.
const shared = /* @__PURE__ */ sharedSource()
// 0.46: a function called once, so that a bundler can drop the text when nothing uses it.
function sharedSource() {
  return `
#ifndef OC_GLOBE_FOOTPRINT
#define OC_GLOBE_FOOTPRINT 1
vec3 ocGlobeDx, ocGlobeDy;
vec2 ocGlobeGrad(vec3 n, vec3 ex, vec3 ey, vec2 texels, out vec2 gx, out vec2 gy){
  float rho2=max(dot(n.xz,n.xz),1e-12),inv=inversesqrt(rho2);
  vec3 east=vec3(n.z,0.,-n.x)*(.15915494309189535*inv*inv);
  vec3 north=vec3(n.y*n.x*inv,-rho2*inv,n.y*n.z*inv)*.3183098861837907;
  gx=vec2(dot(ex,east),dot(ex,north));
  gy=vec2(dot(ey,east),dot(ey,north));
  // Toward a pole one pixel spans ever more longitude. Limit that stretch against the pixel's own arc
  // (also the latitude footprint at the pole itself, where the northward axis degenerates). Squared texels.
  float along=dot(vec2(gx.x,gy.x),vec2(gx.x,gy.x))*texels.x*texels.x;
  float limit=${(SURFACE_IMAGE_ANISOTROPY ** 2).toFixed(1)}*texels.y*texels.y*max(gx.y*gx.y+gy.y*gy.y,max(dot(ex,ex),dot(ey,ey))*.10132118364233778);
  if(along>limit){float k=sqrt(limit/along);gx.x*=k;gy.x*=k;}
  return vec2(atan(n.x,n.z)*.15915494309189535+.5,.5-asin(clamp(n.y,-1.,1.))*.3183098861837907);
}
#endif
`
}

export function globeSampler(slot:'surfaceImage'|'cloudImage'|'discRelief'|'waterMask') {
  const flag = slot==='surfaceImage'?'hasSurfaceImage':slot==='cloudImage'?'hasCloudImage':slot==='waterMask'?'hasWaterMask':'hasDiscRelief'
  return `${shared}
uniform sampler2D ${slot}; uniform float ${flag};
vec4 ${slot}Sample(vec3 n){
#ifdef OC_GLOBE_EXPLICIT
  vec3 ex=ocGlobeDx,ey=ocGlobeDy;
#else
  vec3 ex=dFdx(n),ey=dFdy(n);
#endif
  vec2 gx,gy;
  vec2 uv=ocGlobeGrad(n,ex,ey,vec2(textureSize(${slot},0)),gx,gy);
  return textureGrad(${slot},uv,gx,gy);
}`
}
