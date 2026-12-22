// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
export const pi = Math.PI, halfPi = pi / 2, quarterPi = pi / 4
export const epsilon = 1e-6, epsilon2 = 1e-12
export const sinci = (x: number) => x ? x / Math.sin(x) : 1
export const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
export const acos = (x: number) => x > 1 ? 0 : x < -1 ? pi : Math.acos(x)
export const sqrt = (x: number) => x > 0 ? Math.sqrt(x) : 0
