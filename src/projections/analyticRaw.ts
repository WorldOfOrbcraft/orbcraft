import {asin, HALF_PI, separableRaw} from './separable'

// Spherical equations from Snyder's An Album of Map Projections (USGS PP 1453)
// and the PROJ projection references. Coefficients use the catalogue's raw units.
const PI = Math.PI
const sqrt = (value: number) => Math.sqrt(Math.max(0, value))

export function millerRaw() {
  return separableRaw((phi, out) => {
    out.g = 1
    out.y = 1.25 * Math.log(Math.tan(PI / 4 + 0.4 * phi))
  }, (y, out) => {
    out.g = 1
    out.phi = 2.5 * (Math.atan(Math.exp(0.8 * y)) - PI / 4)
  })
}

export function faheyRaw() {
  const width = Math.cos(35 * PI / 180), height = 1 + width
  const parallelWidth = (tangent: number) => width * sqrt(1 - tangent * tangent)
  return separableRaw((phi, out) => {
    const tangent = Math.tan(phi / 2)
    out.g = parallelWidth(tangent)
    out.y = height * tangent
  }, (y, out) => {
    const tangent = y / height
    out.g = parallelWidth(tangent)
    out.phi = 2 * Math.atan(tangent)
  })
}

export function eckert1Raw() {
  const scale = Math.sqrt(8 / (3 * PI))
  const width = (phi: number) => scale * (1 - Math.abs(phi) / PI)
  return separableRaw((phi, out) => { out.g = width(phi); out.y = scale * phi },
    (y, out) => { out.phi = y / scale; out.g = width(out.phi) })
}

export function eckert2Raw() {
  const width = 2 / Math.sqrt(6 * PI), height = Math.sqrt(2 * PI / 3)
  return separableRaw((phi, out) => {
    const parallel = Math.sqrt(4 - 3 * Math.sin(Math.abs(phi)))
    out.g = width * parallel
    out.y = Math.sign(phi) * height * (2 - parallel)
  }, (y, out) => {
    const parallel = 2 - Math.abs(y) / height
    out.g = width * parallel
    out.phi = Math.sign(y) * asin((4 - parallel * parallel) / 3)
  })
}

export function eckert3Raw() {
  const scale = 2 / Math.sqrt(PI * (4 + PI))
  const width = (phi: number) => scale * (1 + sqrt(1 - 4 * phi * phi / (PI * PI)))
  return separableRaw((phi, out) => { out.g = width(phi); out.y = 2 * scale * phi },
    (y, out) => { out.phi = y / (2 * scale); out.g = width(out.phi) })
}

export function eckert5Raw() {
  const scale = 2 / Math.sqrt(2 + PI)
  const width = (phi: number) => scale * (1 + Math.cos(phi)) / 2
  return separableRaw((phi, out) => { out.g = width(phi); out.y = scale * phi },
    (y, out) => { out.phi = y / scale; out.g = width(out.phi) })
}

export function eckert6Raw() {
  const scale = 1 / Math.sqrt(2 + PI)
  const limit = 1 + HALF_PI
  const width = (theta: number) => scale * (1 + Math.cos(theta))
  return separableRaw((phi, out) => {
    const target = limit * Math.sin(phi)
    let theta = phi
    // The auxiliary angle is monotone. Its derivative stays at least 1 on the map.
    for (let i = 0; i < 10; i++) {
      const step = (theta + Math.sin(theta) - target) / (1 + Math.cos(theta))
      theta -= step
      if (Math.abs(step) < 1e-12) break
    }
    out.g = width(theta)
    out.y = 2 * scale * theta
  }, (y, out) => {
    const theta = y / (2 * scale)
    out.g = width(theta)
    out.phi = asin((theta + Math.sin(theta)) / limit)
  })
}

export function crasterRaw() {
  const width = Math.sqrt(3 / PI), height = Math.sqrt(3 * PI)
  const parallelWidth = (angle: number) => width * (2 * Math.cos(2 * angle) - 1)
  return separableRaw((phi, out) => {
    const angle = phi / 3
    out.g = parallelWidth(angle)
    out.y = height * Math.sin(angle)
  }, (y, out) => {
    const angle = asin(y / height)
    out.g = parallelWidth(angle)
    out.phi = 3 * angle
  })
}

export function foucautRaw() {
  const height = Math.sqrt(PI)
  const width = (phi: number) => (1 + Math.cos(phi)) * Math.cos(phi) / height
  return separableRaw((phi, out) => { out.g = width(phi); out.y = height * Math.tan(phi / 2) },
    (y, out) => { out.phi = 2 * Math.atan(y / height); out.g = width(out.phi) })
}

/** Kavrayskiy VII and its equator-normalized form, Wagner VI. */
export function ellipticParallelsRaw(equator: number) {
  const width = (phi: number) => equator * sqrt(1 - 3 * (phi / PI) ** 2)
  return separableRaw((phi, out) => { out.g = width(phi); out.y = phi },
    (y, out) => { out.phi = y; out.g = width(y) })
}

export function timesRaw() {
  const height = 1.70711
  const width = (tangent: number) => 0.74482 - 0.34588 * Math.sin(PI / 4 * tangent) ** 2
  return separableRaw((phi, out) => {
    const tangent = Math.tan(phi / 2)
    out.g = width(tangent)
    out.y = height * tangent
  }, (y, out) => {
    const tangent = y / height
    out.g = width(tangent)
    out.phi = 2 * Math.atan(tangent)
  })
}

export function collignonRaw() {
  const rootPi = Math.sqrt(PI)
  const raw = (lambda: number, phi: number): [number, number] => {
    const distanceFromPole = sqrt(1 - Math.sin(phi))
    return [lambda * (2 / rootPi) * distanceFromPole, rootPi * (1 - distanceFromPole)]
  }
  return Object.assign(raw, {
    invert(x: number, y: number): [number, number] {
      const distanceFromPole = 1 - y / rootPi
      return [distanceFromPole === 0 ? 0 : x * rootPi / (2 * Math.abs(distanceFromPole)), asin(1 - distanceFromPole ** 2)]
    },
  })
}

function pattersonHeight(phi: number) {
  const square = phi * phi
  return phi * (1.0148 + square * square * (0.23185 + square * (-0.14499 + 0.02406 * square)))
}

export function pattersonRaw() {
  return separableRaw((phi, out) => { out.g = 1; out.y = pattersonHeight(phi) }, (y, out) => {
    // Preserve the catalogue's rounded maximum ordinate when inverting beyond the map.
    const target = Math.max(-1.790857183, Math.min(1.790857183, y))
    let phi = target / 1.0148
    for (let i = 0; i < 12; i++) {
      const square = phi * phi
      const slope = 1.0148 + square * square * (1.15925 + square * (-1.01493 + 0.21654 * square))
      const step = (pattersonHeight(phi) - target) / slope
      phi -= step
      if (Math.abs(step) < 1e-12) break
    }
    out.g = 1
    out.phi = phi
  })
}
