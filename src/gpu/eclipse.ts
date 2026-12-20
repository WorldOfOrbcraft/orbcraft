import type {AtmosphereScattering} from './atmosphereScattering'

/** Centre relative to the receiver. All four quantities and the receiver radius use one length unit. */
export interface EclipseBody {
  readonly x:number
  readonly y:number
  readonly z:number
  readonly radius:number
  /**
   * The caster's atmosphere (0.49, docs/guides/realism.md): sunlight it refracts into its umbra lights the receiver,
   * reddened by the grazing path (a total lunar eclipse). Ignored unless set; see `eclipseLight`.
   */
  readonly atmosphere?:CasterAtmosphere
}

/** A caster's air for the refracted umbral light (0.49). */
export interface CasterAtmosphere {
  /** Its scattering parameters, SI (e.g. `EARTH_ATMOSPHERE`). */
  readonly scattering:AtmosphereScattering
  /** The caster's radius in metres, which scales the heights. */
  readonly radiusM:number
  /** n − 1 at its surface (`surfaceRefractivity(EARTH_GAS)` ≈ 2.78 × 10⁻⁴). */
  readonly refractivity:number
  /** Lowest grazing height that passes, m (cloud tops, terrain). Default 0. */
  readonly minHeightM?:number
}

/** Options of `createEclipseField` (0.49). Without them the field is the 0.48 field. */
export interface EclipseOptions {
  /** Linear limb-darkening coefficient of the source, 0..1 (`SOLAR_LIMB_DARKENING` = 0.6 for the Sun). Default 0, uniform. */
  readonly limbDarkening?:number
}

/** Parallel rays from a disc of the stated angular radius (radians), e.g. for a sandbox without a star. */
export interface DistantSun {
  readonly x:number
  readonly y:number
  readonly z:number
  readonly angularRadius:number
}

export const eclipseUniformNames=['ocSun','ocParallax','ocCasters[0]','ocCasterCount'] as const

/** Upload one field for the program using eclipseGLSL. Always clear a previous shadow. */
export function bindEclipse(gl:WebGL2RenderingContext,uniforms:Record<typeof eclipseUniformNames[number],WebGLUniformLocation|null>,field?:EclipseField){
  gl.uniform1i(uniforms.ocCasterCount,field?.count??0)
  if(!field)return
  gl.uniform4fv(uniforms.ocSun,field.sun)
  gl.uniform1f(uniforms.ocParallax,field.parallax)
  gl.uniform4fv(uniforms['ocCasters[0]'],field.casters)
}

export const ECLIPSE_CAPACITY=4
const capacity=ECLIPSE_CAPACITY
/** Prepared in the receiver's axes, positions in units of receiver radius. Treat as immutable. */
export interface EclipseField {
  /** Unit direction and sine of the apparent angular radius at the centre. */
  readonly sun:Float32Array
  /** Receiver radius / distance to the source. Zero for parallel rays. */
  readonly parallax:number
  /** Up to four foreground spheres, each x,y,z,r. */
  readonly casters:Float32Array
  readonly count:number
  /** Further candidates cut by the bound, after geometric rejection. */
  readonly omitted:number
  /** Linear limb darkening of the source (0.49), when asked for. */
  readonly limb?:number
  /**
   * Per caster, eight floats in receiver radii (0.49): Rayleigh scale height, grazing refraction at the surface,
   * Mie scale height, lowest height, grazing optical depths at the surface (Rayleigh red, green, blue; Mie).
   * Present when a selected caster has an `atmosphere`.
   */
  readonly refraction?:Float32Array
}

const sphere=(b:EclipseBody)=>Number.isFinite(b.radius)&&b.radius>0

/**
 * Cull spheres outside the envelope joining the source and receiver. Supply relative,
 * simultaneous positions in one frame. Camera distance and marker sizes never enter.
 * Undefined means no possible shadow. Ignore bodies intersecting the receiver or light.
 */
export function createEclipseField(radius:number,light:EclipseBody|DistantSun,others:Iterable<EclipseBody>,options?:EclipseOptions):EclipseField|undefined{
  const limb=options?.limbDarkening
  if(limb!==undefined&&!(limb>=0&&limb<=1))throw RangeError('Limb darkening must lie in [0, 1]')
  const d=Math.hypot(light.x,light.y,light.z)
  if(!(radius>0&&Number.isFinite(radius)&&d>0&&Number.isFinite(d)))throw RangeError('Invalid eclipse geometry')
  const distant='angularRadius' in light
  if(distant?!(light.angularRadius>0&&light.angularRadius<Math.PI/2):!sphere(light)||d<light.radius+radius)
    throw RangeError('Invalid solar disc')
  const lx=light.x/d,ly=light.y/d,lz=light.z/d
  const angular=distant?Math.sin(light.angularRadius):light.radius/d, parallax=distant?0:radius/d
  // In the axial section the tangent line of both circles has unit normal
  // (cosine, -sine) and signed offset R. Expand it by the caster radius.
  const sine=angular-parallax,cosine=Math.sqrt(Math.max(0,1-sine*sine))
  let hits:{body:EclipseBody;size:number}[]|undefined
  for(const b of others){
    if(!sphere(b))continue
    const {x,y,z,radius:r}=b,axial=x*lx+y*ly+z*lz
    if(!(axial>0)||(!distant&&axial>=d))continue
    const radial2=(y*lz-z*ly)**2+(z*lx-x*lz)**2+(x*ly-y*lx)**2
    const margin=radius+r+axial*sine
    if(radial2*cosine*cosine>margin*margin)continue
    const dist=Math.hypot(x,y,z)
    if(!Number.isFinite(dist)||dist<radius+r||(!distant&&Math.hypot(x-light.x,y-light.y,z-light.z)<r+light.radius))continue
    const size=r/(dist-radius)
    if(!hits)hits=[]
    hits.push({body:b,size})
  }
  if(!hits)return
  if(hits.length>capacity)hits.sort((a,b)=>b.size-a.size)
  const casters=new Float32Array(capacity*4),count=Math.min(hits.length,capacity)
  for(let i=0;i<count;i++){
    const b=hits[i].body
    casters.set([b.x/radius,b.y/radius,b.z/radius,b.radius/radius],i*4)
  }
  const field:EclipseField={sun:new Float32Array([lx,ly,lz,angular]),parallax,casters,count,omitted:hits.length-count}
  let refraction:Float32Array|undefined
  for(let i=0;i<count;i++){
    const air=hits[i].body.atmosphere
    if(!air)continue
    refraction??=new Float32Array(capacity*8)
    refraction.set(casterAir(air,hits[i].body.radius/radius),i*8)
  }
  if(!limb&&!refraction)return field
  return {...field,...(limb?{limb}:{}),...(refraction?{refraction}:{})}
}

// Grazing-ray constants of a caster's air in receiver radii (eclipseLight.ts): a horizontal ray's column through an
// exponential layer of scale height H on a sphere of radius R is √(2πRH)·n₀ (Chapman, both halves); its bending is
// (n₀ − 1)·√(2πR/H).
function casterAir(air:CasterAtmosphere,radius:number){
  const {scattering:s,radiusM:R,refractivity,minHeightM=0}=air
  if(!(R>0&&Number.isFinite(R)&&refractivity>=0&&Number.isFinite(refractivity)&&minHeightM>=0&&s.rayleighHeightM>0&&s.mieHeightM>0))
    throw RangeError('A caster atmosphere needs a positive radius, refractivity ≥ 0 and heights ≥ 0')
  const toRadii=radius/R,HR=s.rayleighHeightM,HM=s.mieHeightM
  const columnR=Math.sqrt(2*Math.PI*R*HR),columnM=Math.sqrt(2*Math.PI*R*HM)
  return [HR*toRadii,refractivity*Math.sqrt(2*Math.PI*R/HR),HM*toRadii,minHeightM*toRadii,
    s.rayleigh[0]*columnR,s.rayleigh[1]*columnR,s.rayleigh[2]*columnR,s.mie*s.mieExtinction*columnM]
}

// Area of a circular segment in a unit disc, with the chord at signed distance t.
// The series avoids subtracting two near-equal quantities for a large foreground limb.
function segment(t:number){
  const c=Math.max(-1,Math.min(1,t)),s=Math.sqrt(Math.max(0,1-c*c))
  const small=s<.1?s*s*s*(2/3+s*s*(1/5+s*s*3/28)):Math.acos(Math.abs(c))-s*Math.abs(c)
  return c<0?Math.PI-small:small
}
/** Fraction of a disc of angular radius a covered by a disc of angular radius b at angular separation d (radians). */
export function discOverlap(a:number,b:number,d:number){
  if(d>=a+b)return 0
  const k=b/a
  if(d<=Math.abs(a-b))return Math.min(1,k*k)
  const chord=((d-b)*(d+b)+a*a)/(2*d)
  return Math.min(1,(segment(chord/a)+k*k*segment((d-chord)/b))/Math.PI)
}

/**
 * Uncovered fraction of a uniformly bright source at one surface point, in
 * receiver radii. Angle-space disc overlap, using the deepest shadow at each
 * point when several penumbras coincide. This is a display model.
 */
export function eclipseVisibility(field:EclipseField,x:number,y:number,z:number):number{
  const {sun,casters,parallax:p,count}=field
  const sx=sun[0]-p*x,sy=sun[1]-p*y,sz=sun[2]-p*z
  const len=Math.sqrt(sx*sx+sy*sy+sz*sz)
  let obscured=0
  for(let j=0;j<4*count;j+=4){
    const bx=casters[j]-x,by=casters[j+1]-y,bz=casters[j+2]-z
    const range=Math.sqrt(bx*bx+by*by+bz*bz),dot=sx*bx+sy*by+sz*bz
    const cross2=(sy*bz-sz*by)**2+(sz*bx-sx*bz)**2+(sx*by-sy*bx)**2
    // sin(a+b) <= sin(a)+sin(b). Outside the penumbra avoid all inverse trig.
    const margin=sun[3]*range+casters[j+3]*len
    if(dot>=0&&cross2>margin*margin)continue
    const a=Math.asin(Math.min(1,sun[3]/len)),b=Math.asin(Math.min(1,casters[j+3]/range))
    const d=Math.atan2(Math.sqrt(cross2),dot)
    obscured=Math.max(obscured,discOverlap(a,b,d))
  }
  return 1-obscured
}

/** Shared by Three and the screen-space discs. Distances in receiver radii.
 * atan(cross,dot) keeps precision for the tiny separations lost by acos(dot). */
export const eclipseGLSL=/* @__PURE__ */ eclipseSource()
// 0.46: a function called once, so that a bundler can drop the text when nothing uses it.
function eclipseSource() {
  return `
uniform vec4 ocSun,ocCasters[${capacity}];
uniform float ocParallax;
uniform int ocCasterCount;
float ocSegment(float t){
  float c=clamp(t,-1.,1.),s=sqrt(max(0.,1.-c*c));
  float area=s<.1?s*s*s*(.666666667+s*s*(.2+s*s*.107142857)):acos(abs(c))-s*abs(c);
  return c<0.?3.141592654-area:area;
}
float ocDiscOverlap(float a,float b,float d){
  if(d>=a+b)return 0.;
  float k=b/a;
  if(d<=abs(a-b))return min(1.,k*k);
  float chord=((d-b)*(d+b)+a*a)/max(.000000000001,2.*d);
  return min(1.,(ocSegment(chord/a)+k*k*ocSegment((d-chord)/b))*.31830988618);
}
float ocHalfAngle(float sine){
  float s=min(1.,sine);
  return s<.1?s*(1.+s*s*(.166666667+s*s*.075)):asin(s);
}
float ocVisibility(vec3 q){
  vec3 sun=ocSun.xyz-ocParallax*q;
  float a=ocHalfAngle(ocSun.w/length(sun));
  float covered=0.;
  for(int i=0;i<${capacity};++i){
    if(i>=ocCasterCount)break;
    vec3 delta=ocCasters[i].xyz-q;
    float b=ocHalfAngle(ocCasters[i].w/length(delta));
    float p=dot(sun,delta),s=length(cross(sun,delta));
    float d=p>0.&&s<.02*p?atan(s/p):atan(s,p);
    covered=max(covered,ocDiscOverlap(a,b,d));
  }
  return 1.-covered;
}
`
}
