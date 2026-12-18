/**
 * Screen footprint of a disc fragment for the globe samplers (docs/disc-gradients.md). Paste after `lensShader`.
 *
 * `ocViewFootprint(view, depth, dx, dy)` returns how the camera-space surface normal `view` (`ocNormal(depth)`)
 * changes per screen pixel along x and y. It is the analytic ray differential of the same orthographic or lens
 * geometry as `ocDiscPoint`: a one-pixel shift of the ray (origin for orthographic, direction for the lens) carried
 * onto the sphere's tangent plane. It takes no screen derivatives, so it is defined in any control flow, including
 * inside the coverage branch where a quad straddles the limb. Toward the limb the true differential grows without
 * bound; the cosine is floored so a pixel there spans what a one-pixel step at the rim does (sqrt(2 * pixel)).
 * Callers rotate the result into the body frame with the same linear map as the normal and store it in
 * `ocGlobeDx`/`ocGlobeDy`.
 */
export const discFootprint = `
void ocViewFootprint(vec3 view, float depth, out vec3 dx, out vec3 dy) {
  vec3 ax = vec3(1.,0.,0.), ay = vec3(0.,1.,0.);
  float scale = 1. / uDisc.z;
  if (uLens.z > 0.) {
    vec3 ray = vec3(uLens.xy - gl_FragCoord.xy, uLens.z);
    scale = max(ocAlong - depth, 0.) * inversesqrt(dot(ray,ray));
    ax -= ocEye * ocEye.x;
    ay -= ocEye * ocEye.y;
  }
  ax *= scale; ay *= scale;
  float mu = max(dot(ocEye, view), sqrt(.5 * scale));
  dx = ax - ocEye * (dot(ax, view) / mu);
  dy = ay - ocEye * (dot(ay, view) / mu);
}
`
