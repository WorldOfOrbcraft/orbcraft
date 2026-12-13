/** Eccentric anomaly for an elliptic orbit. Inputs and result in radians. */
export function eccentricAnomaly(phase:number, e:number) {
  const M = Math.atan2(Math.sin(phase),Math.cos(phase))
  // Newton inside a monotone bracket. Fall back to bisection near a flat periapsis.
  let lo = -Math.PI, hi = Math.PI, E = M
  for (let j=0; j<80; j++) {
    const f = E-e*Math.sin(E)-M
    if (f===0) break
    if (f>0) hi=E
    else lo=E
    const next = E-f/(1-e*Math.cos(E))
    if (next===E) break
    E = next>lo && next<hi ? next : (lo+hi)/2
  }
  return E
}
