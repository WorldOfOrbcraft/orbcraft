import type {SphereLens} from '../../simulation/impactCamera'

/** Conservative tangent bounds, including the atmosphere. Near an eye-plane crossing the limb can be unbounded. */
export function sphereBounds(lens:SphereLens,extent:number,width:number,height:number) {
  const {center:[a,b,c],x,y,focal}=lens,z=-c
  if(!(focal>0)||![a,b,c,x,y,focal].every(Number.isFinite)||z<=-extent)return
  if(z<=extent)return {left:0,right:width,top:0,bottom:height}
  const den=z*z-extent*extent
  const dx=extent*Math.sqrt(den+a*a),dy=extent*Math.sqrt(den+b*b)
  const left=Math.max(0,Math.floor(x+focal*(a*z-dx)/den)-2)
  const right=Math.min(width,Math.ceil(x+focal*(a*z+dx)/den)+2)
  const top=Math.max(0,Math.floor(y-focal*(b*z+dy)/den)-2)
  const bottom=Math.min(height,Math.ceil(y-focal*(b*z-dy)/den)+2)
  if(left<right&&top<bottom)return {left,right,top,bottom}
}

export interface LensSample {
  viewX:number;viewY:number;viewZ:number
  x:number;y:number;z:number;mu:number;limb:number;dx:number;dy:number;d2:number
  /** Camera-space closest point of the ray to the centre and unit direction toward the eye (0.30, tidal figures). */
  ox:number;oy:number;oz:number;ix:number;iy:number;iz:number
}
export const emptySample=():LensSample=>({viewX:0,viewY:0,viewZ:0,x:0,y:0,z:0,mu:0,limb:1,dx:0,dy:0,d2:0,ox:0,oy:0,oz:0,ix:0,iy:0,iz:1})
/** Intersect a camera ray with a sphere. x/y/z are world normals, dx/dy the vector in the ray's tangent plane. */
export function sampleLens(lens:SphereLens,x:number,y:number,out:LensSample){
  const [a,b,c]=lens.center
  const u=(lens.x-x)/lens.focal,v=(y-lens.y)/lens.focal
  const iz=1/Math.sqrt(u*u+v*v+1),ix=u*iz,iy=v*iz
  const along=-(a*ix+b*iy+c*iz)
  if(!(along>0))return false
  const t=Math.min(1,along/Math.sqrt(Math.max(1e-9,a*a+b*b+c*c-1)))
  out.limb=t*t*(3-2*t)
  const px=-a-ix*along,py=-b-iy*along,pz=-c-iz*along
  out.ox=px;out.oy=py;out.oz=pz;out.ix=ix;out.iy=iy;out.iz=iz
  out.dx=px-ix*pz/(1+iz);out.dy=py-iy*pz/(1+iz)
  const d2=out.d2=out.dx*out.dx+out.dy*out.dy
  const mu=out.mu=Math.sqrt(Math.max(0,1-d2))
  const f=d2>1?1/Math.sqrt(d2):1
  const X=(px+mu*ix)*f,Y=(py+mu*iy)*f,Z=(pz+mu*iz)*f
  out.viewX=X;out.viewY=Y;out.viewZ=Z
  const [A,B,C]=lens.axes
  out.x=X*A[0]+Y*A[1]+Z*A[2];out.y=X*B[0]+Y*B[1]+Z*B[2];out.z=X*C[0]+Y*C[1]+Z*C[2]
  return true
}

// Camera-space eye-to-centre is measured in body radii, keeping the GPU independent of scene units.
export const lensShader=`
uniform vec3 uLens, uSphere;
uniform mat3 uAxes;
vec3 ocEye, ocNearest;
float ocLimb, ocAlong;
vec2 ocDiscPoint() {
  ocEye = vec3(0.,0.,1.);
  ocLimb = 1.; ocAlong = 0.;
  if(uLens.z<=0.) {
    vec2 q = (gl_FragCoord.xy-uDisc.xy)/uDisc.z;
    ocNearest = vec3(q,0.);
    return q;
  }
  ocEye = normalize(vec3(uLens.xy-gl_FragCoord.xy,uLens.z));
  float along = -dot(uSphere,ocEye);
  if(along <= 0.) discard;
  // A camera within the atmosphere sees a finite column in front of it.
  // Fade to zero as the closest point on the ray goes behind the observer.
  ocAlong = along;
  ocLimb = smoothstep(0., sqrt(max(1.e-9,dot(uSphere,uSphere)-1.)), along);
  ocNearest = -uSphere - along*ocEye;
  return ocNearest.xy - ocEye.xy*(ocNearest.z/(1.+ocEye.z));
}
vec3 ocNormal(float depth) {return normalize(ocNearest+ocEye*depth);}
vec3 ocWorld(vec3 v) {return uLens.z<=0.?v:transpose(uAxes)*v;}
vec3 ocView(vec3 v) {return uLens.z<=0.?v:uAxes*v;}
// A tidal figure (0.30, docs/render-0300.md §1) sets these in the natural program: the squared closest approach of
// the ray in the unit-sphere space of the figure, and the unit direction of the surface point in view space. A
// negative radius keeps the sphere.
float ocFigureR2 = -1.;
vec3 ocFigureDir;
vec3 ocShellPoint(float r2) {return ocFigureR2 >= 0. ? ocFigureDir : ocNormal(sqrt(max(0.,1.-r2)));}
`
