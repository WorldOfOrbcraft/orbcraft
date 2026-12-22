// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {RAD as radians, DEG as degrees} from '../../core/angles'

const height = 1.593415793900743
const K = [
  [0.9986, -0.062 * height],
  [1.0000, 0.0000 * height],
  [0.9986, 0.0620 * height],
  [0.9954, 0.1240 * height],
  [0.9900, 0.1860 * height],
  [0.9822, 0.2480 * height],
  [0.9730, 0.3100 * height],
  [0.9600, 0.3720 * height],
  [0.9427, 0.4340 * height],
  [0.9216, 0.4958 * height],
  [0.8962, 0.5571 * height],
  [0.8679, 0.6176 * height],
  [0.8350, 0.6769 * height],
  [0.7986, 0.7346 * height],
  [0.7597, 0.7903 * height],
  [0.7186, 0.8435 * height],
  [0.6732, 0.8936 * height],
  [0.6213, 0.9394 * height],
  [0.5722, 0.9761 * height],
  [0.5322, 1.0000 * height]
]

function robinsonRaw(lambda: number, phi: number): [number, number] {
  var i = Math.min(18, Math.abs(phi) * 36 / Math.PI),
      i0 = Math.floor(i),
      di = i - i0,
      ax = (k = K[i0])[0],
      ay = k[1],
      bx = (k = K[++i0])[0],
      by = k[1],
      cx = (k = K[Math.min(19, ++i0)])[0],
      cy = k[1],
      k
  return [
    lambda * (bx + di * (cx - ax) / 2 + di * di * (cx - 2 * bx + ax) / 2),
    Math.sign(phi) * (by + di * (cy - ay) / 2 + di * di * (cy - 2 * by + ay) / 2)
  ]
}

robinsonRaw.invert = function(x: number, y: number): [number, number] {
  var phi = y * degrees,
      i = Math.min(18, Math.abs(phi / 5)),
      i0 = Math.max(0, Math.floor(i))
  do {
    var ay = K[i0][1],
        by = K[i0 + 1][1],
        cy = K[Math.min(19, i0 + 2)][1],
        u = cy - ay,
        v = cy - 2 * by + ay,
        t = 2 * (Math.abs(y) - by) / u,
        c = v / u,
        di = t * (1 - c * t * (1 - 2 * c * t))
    if (di >= 0 || i0 === 1) {
      phi = (y >= 0 ? 5 : -5) * (di + i)
      var j = 50, delta
      do {
        i = Math.min(18, Math.abs(phi) / 5)
        i0 = Math.floor(i)
        di = i - i0
        ay = K[i0][1]
        by = K[i0 + 1][1]
        cy = K[Math.min(19, i0 + 2)][1]
        phi -= (delta = Math.sign(y) * (by + di * (cy - ay) / 2 + di * di * (cy - 2 * by + ay) / 2) - y) * degrees
      } while (Math.abs(delta) > 1e-12 && --j > 0)
      break
    }
  } while (--i0 >= 0)
  var ax = K[i0][0],
      bx = K[i0 + 1][0],
      cx = K[Math.min(19, i0 + 2)][0]
  return [
    x / (bx + di * (cx - ax) / 2 + di * di * (cx - 2 * bx + ax) / 2),
    phi * radians
  ]
}

export function geoRobinson() {
  return geoProjection(robinsonRaw)
      .scale(152.63)
}
