// Barnes-Hut octree of the collision kernel (./collisions), on structure-of-arrays slots. Two users share one build:
// passive-passive gravity (`passiveGravity: {tree}`, 0.30, a walk per body) and gravity among the non-passive bodies
// (`activeGravity: {tree}`, 0.38, a walk per leaf group). A planar world is an octree with every z = 0.
//
// Pair law (the one of ./collisions): acceleration on i from j is G m_j d / (max(|d|^2, (r_i + r_j)^2) + eps^2)^(3/2).
//
// A cell of side l whose centre of mass is d away and δ from its geometric centre acts as a point mass when
// d > l / theta + δ (Barnes 1994; Salmon and Warren 1994) and no body of the cell can touch the probe
// (d > b_max + r_max + r, b_max the farthest body from the centre of mass), since the pair law floors the separation at
// r_i + r_j. Other cells are opened; leaves use the exact pair law. theta = 0 opens every cell.
//
// Error bound of an accepted cell (0.38, docs/guides/dynamics.md). Bodies at c + s_k with sum m_k s_k = 0 (c the
// centre of mass), |s_k| <= b, probe at distance d > b with no body touching. The monopole's first-order term vanishes,
// so the error is the second-order Taylor remainder of g(u) = u / (|u|^2 + eps^2)^(3/2) = -grad psi,
// psi(u) = 1 / sqrt(|u|^2 + eps^2) = 1 / |(u, eps)| in R^4. The k-th directional derivative of 1 / |X| is
// k! P_k(cos gamma) / |X|^(k+1) (the Legendre generating function), so the third derivative of psi, a symmetric
// trilinear form whose norm is its largest value on one unit vector (Banach 1938), is at most 6 / |X|^4, and on the
// segment from c to c + s_k |X|^2 >= (d - b)^2 + eps^2. Hence
//   |a_cell - a_exact| <= 3 G B2 / ((d - b)^2 + eps^2)^2,   B2 = sum m_k |s_k|^2 <= M b^2,
// which for eps = 0 and b << d is the quadrupole size 3 G M b^2 / d^4 (Salmon and Warren 1994 give the same leading
// term). Summed over the accepted cells it bounds a body's error, before rounding; `bound` returns that sum.
//
// Symmetric cell pairs (0.39, `symmetric`): an accepted pair A, B with R = c_B − c_A gives the bodies of A the field of
// B's monopole expanded to first order about c_A, G M_B (g(R) − J(R) s), s = x − c_A, J = dg/dR, and the bodies of B
// the same about c_B with −R: G M_A (−g(R) − J(R) s) (J is even in R). Summed with the masses, sum m_a s_a = 0, so A
// takes G M_A M_B g(R) and B its opposite: momentum is conserved by every accepted pair as by every exact pair, up to
// rounding (Dehnen 2000, 2002: falcON's interaction with its field taken to first order). The expansions are added up
// per cell and passed down the tree, each child shifted to its centre of mass (exact for a linear field), so a pair
// costs O(1) instead of O(|A| + |B|). Error of a body of A, |s| <= b_A: the monopole's error of the file header at
// distance at least |R| − b_A, plus the second-order Taylor remainder of the monopole's field along s, whose second
// derivative is the third derivative of psi (at most 6 / |X|^4), so
//   |a − a_exact| <= 3 G (B2_B / ((|R| − b_A − b_B)^2 + eps^2)^2 + M_B b_A^2 / ((|R| − b_A)^2 + eps^2)^2),
// both gaps positive under the opening test. `bound` adds this per cell pair.

/** Node arrays of a built tree. A leaf covers perm[first, first + count); an inner node's children are nodes first ..
 * first + count - 1 (only non-empty octants). `open` is the distance from the centre of mass inside which the node is
 * opened (before adding the probe's radius): max(l / theta + δ, b_max + r_max), Infinity for theta = 0. */
export interface GravityTree {
  nodes: number, perm: Int32Array, scratch: Int32Array
  mass: Float64Array, cx: Float64Array, cy: Float64Array, cz: Float64Array, open: Float64Array, rmax: Float64Array
  /** sum m |s|^2 about the centre of mass, and the largest |s|: the error bound's B2 and b. */
  b2: Float64Array, bmax: Float64Array
  first: Int32Array, count: Int32Array, leaf: Uint8Array
  /** Every node's bodies are perm[from, from + size); `side` is its cube's edge l. */
  from: Int32Array, size: Int32Array, side: Float64Array
  counts: Int32Array, starts: Int32Array
}

const MAX_DEPTH = 40

function nodeArrays(t: Partial<GravityTree>, cap: number, keep: number) {
  const grow = <T extends Float64Array | Int32Array | Uint8Array>(a: T | undefined, make: (n: number) => T): T => {
    if (a && a.length >= cap) return a
    const b = make(cap)
    if (a && keep) b.set(a.subarray(0, keep) as never)
    return b
  }
  const f = (n: number) => new Float64Array(n), i = (n: number) => new Int32Array(n)
  t.mass = grow(t.mass, f); t.cx = grow(t.cx, f); t.cy = grow(t.cy, f); t.cz = grow(t.cz, f); t.open = grow(t.open, f)
  t.rmax = grow(t.rmax, f); t.b2 = grow(t.b2, f); t.bmax = grow(t.bmax, f)
  t.first = grow(t.first, i); t.count = grow(t.count, i); t.leaf = grow(t.leaf, n => new Uint8Array(n))
  t.from = grow(t.from, i); t.size = grow(t.size, i); t.side = grow(t.side, f)
}

/**
 * Builds the octree over `slots` (in that order; ties inside an octant keep it). Leaves hold up to `leafSize` bodies,
 * or any number at depth 40 (coincident bodies). `reuse` lends the arrays of an earlier tree. `z` null is the plane.
 */
export function buildGravityTree(x: Float64Array, y: Float64Array, z: Float64Array | null, m: Float64Array, r: Float64Array,
  slots: ArrayLike<number>, theta: number, leafSize: number, reuse?: GravityTree): GravityTree {
  const np = slots.length
  const t = (reuse ?? {}) as GravityTree
  if (!t.perm || t.perm.length < np) {t.perm = new Int32Array(np); t.scratch = new Int32Array(np)}
  for (let p = 0; p < np; p++) t.perm[p] = slots[p]
  nodeArrays(t, 2 * np + 16, 0)
  if (!t.counts) {t.counts = new Int32Array(8 * (MAX_DEPTH + 1)); t.starts = new Int32Array(9 * (MAX_DEPTH + 1))}
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  for (let p = 0; p < np; p++) {
    const i = slots[p]
    if (x[i] < x0) x0 = x[i]; if (x[i] > x1) x1 = x[i]; if (y[i] < y0) y0 = y[i]; if (y[i] > y1) y1 = y[i]
    const zi = z ? z[i] : 0
    if (zi < z0) z0 = zi; if (zi > z1) z1 = zi
  }
  const {perm, scratch, counts, starts} = t
  let nodes = 1
  function build(node: number, from: number, k: number, ox: number, oy: number, oz: number, h: number, depth: number) {
    const {mass, cx, cy, cz, open, rmax: rmaxOf, b2: b2Of, bmax: bmaxOf, first, count, leaf} = t
    let M = 0, sx = 0, sy = 0, sz = 0, rmax = 0
    for (let c = from; c < from + k; c++) {
      const i = perm[c], mi = m[i]
      M += mi; sx += mi * x[i]; sy += mi * y[i]; sz += mi * (z ? z[i] : 0)
      if (r[i] > rmax) rmax = r[i]
    }
    const gx = sx / M, gy = sy / M, gz = sz / M
    let b2 = 0, B2 = 0
    for (let c = from; c < from + k; c++) {
      const i = perm[c], dx = x[i] - gx, dy = y[i] - gy, dz = (z ? z[i] : 0) - gz, d2 = dx * dx + dy * dy + dz * dz
      if (d2 > b2) b2 = d2
      B2 += m[i] * d2
    }
    const bmax = Math.sqrt(b2)
    mass[node] = M; cx[node] = gx; cy[node] = gy; cz[node] = gz; rmaxOf[node] = rmax; b2Of[node] = B2; bmaxOf[node] = bmax
    t.from[node] = from; t.size[node] = k; t.side[node] = 2 * h
    open[node] = theta > 0 ? Math.max(2 * h / theta + Math.hypot(gx - ox, gy - oy, gz - oz), bmax + rmax) : Infinity
    if (k <= leafSize || depth >= MAX_DEPTH) {leaf[node] = 1; first[node] = from; count[node] = k; return}
    // Counting sort of the range into octants, stable in slot order.
    const cnt = depth * 8, st = depth * 9
    for (let o = 0; o < 8; o++) counts[cnt + o] = 0
    for (let c = from; c < from + k; c++) {const i = perm[c]; counts[cnt + ((x[i] >= ox ? 1 : 0) | (y[i] >= oy ? 2 : 0) | ((z ? z[i] : 0) >= oz ? 4 : 0))]++}
    let used = 0
    starts[st] = 0
    for (let o = 0; o < 8; o++) {starts[st + o + 1] = starts[st + o] + counts[cnt + o]; if (counts[cnt + o]) used++}
    for (let c = from; c < from + k; c++) {
      const i = perm[c], o = (x[i] >= ox ? 1 : 0) | (y[i] >= oy ? 2 : 0) | ((z ? z[i] : 0) >= oz ? 4 : 0)
      scratch[from + starts[st + o]++] = i
    }
    for (let c = from; c < from + k; c++) perm[c] = scratch[c]
    const child = nodes
    nodes += used
    // Chains of one-child nodes (tight clusters) can outgrow the first estimate.
    if (nodes > t.mass.length) nodeArrays(t, 2 * nodes, child)
    t.leaf[node] = 0; t.first[node] = child; t.count[node] = used
    const q = h / 2
    // starts[o] now holds the end of octant o; its start is the end minus its count.
    for (let o = 0, c = child; o < 8; o++) if (counts[cnt + o]) {
      const k2 = counts[cnt + o]
      build(c++, from + starts[st + o] - k2, k2, ox + (o & 1 ? q : -q), oy + (o & 2 ? q : -q), oz + (o & 4 ? q : -q), q, depth + 1)
    }
  }
  t.nodes = 0
  if (np) build(0, 0, np, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.max(x1 - x0, y1 - y0, z1 - z0) / 2 * (1 + 1e-12) || 1, 0)
  t.nodes = nodes
  return t
}

/** Bodies in tree order and their accumulators (x, y, z, mass, radius; ax, ay, az, bound), and the field expansions
 * of `symmetric` per node (10 numbers each), kept between calls. */
export interface TreeWork {p: Float64Array[], q: Float64Array[], c?: Float64Array}

export function treeWork(): TreeWork {return {p: [], q: []}}

/**
 * Accelerations of the tree's bodies from one another, added into ax, ay (and az with z), by a dual walk over pairs
 * of cells (Appel 1985; Dehnen 2000) with bodies copied into tree order, so every inner loop runs over contiguous
 * memory. Two cells A and B are accepted when each is accepted, by the per-body test of the file header, for every
 * body of the other: |c_A − c_B| > open_B + b_max,A + r_max,A and the same with A and B swapped (b_max + r_max bounds
 * every body's distance from its centre of mass plus its radius). Accepted, each cell's bodies take the other's
 * monopole; otherwise the larger cell (by edge) is split, and two leaves sum their pairs exactly, each pair once with
 * equal and opposite forces (the summation of the all-pairs loop). A cell meets itself through its children.
 * With `bound`, adds to each body the error bound of the cells accepted for it (file header). Deterministic: the
 * order of every sum is fixed by the build. `symmetric` (0.39): an accepted pair gives each cell the other's monopole
 * field expanded to first order about its own centre of mass (file header), so the pair's forces are equal and opposite
 * and momentum is conserved; the expansions are passed down the tree once at the end.
 */
export function mutualAccelerations(t: GravityTree, x: Float64Array, y: Float64Array, z: Float64Array | null, m: Float64Array,
  r: Float64Array, G: number, soft2: number, ax: Float64Array, ay: Float64Array, az: Float64Array | null,
  work: TreeWork, bound: Float64Array | null = null, symmetric = false) {
  if (!t.nodes) return
  const {perm, mass, cx, cy, cz, open, rmax, bmax, b2, first, count, leaf, from, size, side} = t, n = size[0]
  if (!work.p[0] || work.p[0].length < n) {
    work.p = Array.from({length: 5}, () => new Float64Array(n)); work.q = Array.from({length: 4}, () => new Float64Array(n))
  }
  const [px, py, pz, pm, pr] = work.p, [qx, qy, qz, qb] = work.q
  for (let c = 0; c < n; c++) {
    const i = perm[c]
    px[c] = x[i]; py[c] = y[i]; pz[c] = z ? z[i] : 0; pm[c] = m[i]; pr[c] = r[i]
    qx[c] = qy[c] = qz[c] = qb[c] = 0
  }
  const three = !!z, withBound = !!bound
  // Monopole of cell B onto the bodies of cell A.
  function cellBody(A: number, B: number) {
    const bx = cx[B], by = cy[B], bz = cz[B], GM = G * mass[B]
    const end = from[A] + size[A]
    if (three) for (let a = from[A]; a < end; a++) {
      const dx = bx - px[a], dy = by - py[a], dz = bz - pz[a], e2 = dx * dx + dy * dy + dz * dz + soft2, k = GM / (e2 * Math.sqrt(e2))
      qx[a] += k * dx; qy[a] += k * dy; qz[a] += k * dz
    } else for (let a = from[A]; a < end; a++) {
      const dx = bx - px[a], dy = by - py[a], e2 = dx * dx + dy * dy + soft2, k = GM / (e2 * Math.sqrt(e2))
      qx[a] += k * dx; qy[a] += k * dy
    }
    if (withBound) {
      const gb = 3 * G * b2[B], bb = bmax[B]
      for (let a = from[A]; a < end; a++) {
        const dx = bx - px[a], dy = by - py[a], dz = bz - pz[a], gap = Math.sqrt(dx * dx + dy * dy + dz * dz) - bb, s2 = gap * gap + soft2
        qb[a] += gb / (s2 * s2)
      }
    }
  }
  // Exact pairs of bodies a in [a0, a1) with b in [b0(a), b1): each pair once, the law of the all-pairs loop.
  function direct(a0: number, a1: number, b0: number, b1: number, self: boolean) {
    if (three) for (let a = a0; a < a1; a++) {
      const xi = px[a], yi = py[a], zi = pz[a], mi = pm[a], ri = pr[a]
      let sx = 0, sy = 0, sz = 0
      for (let b = self ? a + 1 : b0; b < b1; b++) {
        const dx = px[b] - xi, dy = py[b] - yi, dz = pz[b] - zi, touch = ri + pr[b]
        const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + soft2
        const k = G / (d2 * Math.sqrt(d2)), kj = k * pm[b], ki = k * mi
        sx += kj * dx; sy += kj * dy; sz += kj * dz
        qx[b] -= ki * dx; qy[b] -= ki * dy; qz[b] -= ki * dz
      }
      qx[a] += sx; qy[a] += sy; qz[a] += sz
    } else for (let a = a0; a < a1; a++) {
      const xi = px[a], yi = py[a], mi = pm[a], ri = pr[a]
      let sx = 0, sy = 0
      for (let b = self ? a + 1 : b0; b < b1; b++) {
        const dx = px[b] - xi, dy = py[b] - yi, touch = ri + pr[b]
        const d2 = Math.max(dx * dx + dy * dy, touch * touch) + soft2
        const k = G / (d2 * Math.sqrt(d2)), kj = k * pm[b], ki = k * mi
        sx += kj * dx; sy += kj * dy
        qx[b] -= ki * dx; qy[b] -= ki * dy
      }
      qx[a] += sx; qy[a] += sy
    }
  }
  // Field expansions of `symmetric`, per node at 10 * node: C0 (x, y, z), then C1 (xx, xy, xz, yy, yz, zz), the bound.
  const nodes = t.nodes
  let C: Float64Array | null = null
  if (symmetric) {
    if (!work.c || work.c.length < 10 * nodes) work.c = new Float64Array(20 * nodes)
    C = work.c
    C.fill(0, 0, 10 * nodes)
  }
  // The accepted pair A, B of `symmetric`: B's monopole field about c_A into A's expansion and A's about c_B into B's.
  function cellCell(A: number, B: number) {
    const Rx = cx[B] - cx[A], Ry = cy[B] - cy[A], Rz = cz[B] - cz[A]
    const R2 = Rx * Rx + Ry * Ry + Rz * Rz, e2 = R2 + soft2, i3 = 1 / (e2 * Math.sqrt(e2)), i5 = 3 * i3 / e2
    const gx = Rx * i3, gy = Ry * i3, gz = Rz * i3
    const jxx = i3 - Rx * Rx * i5, jxy = -Rx * Ry * i5, jxz = -Rx * Rz * i5, jyy = i3 - Ry * Ry * i5, jyz = -Ry * Rz * i5, jzz = i3 - Rz * Rz * i5
    const a = 10 * A, b = 10 * B, ka = G * mass[B], kb = G * mass[A], c = C!
    c[a] += ka * gx; c[a + 1] += ka * gy; c[a + 2] += ka * gz
    c[a + 3] -= ka * jxx; c[a + 4] -= ka * jxy; c[a + 5] -= ka * jxz; c[a + 6] -= ka * jyy; c[a + 7] -= ka * jyz; c[a + 8] -= ka * jzz
    c[b] -= kb * gx; c[b + 1] -= kb * gy; c[b + 2] -= kb * gz
    c[b + 3] -= kb * jxx; c[b + 4] -= kb * jxy; c[b + 5] -= kb * jxz; c[b + 6] -= kb * jyy; c[b + 7] -= kb * jyz; c[b + 8] -= kb * jzz
    if (withBound) {
      const d = Math.sqrt(R2), ba = bmax[A], bb = bmax[B], both = d - ba - bb, nearA = d - ba, nearB = d - bb
      const s2 = both * both + soft2, sa = nearA * nearA + soft2, sb = nearB * nearB + soft2
      c[a + 9] += 3 * G * (b2[B] / (s2 * s2) + mass[B] * ba * ba / (sa * sa))
      c[b + 9] += 3 * G * (b2[A] / (s2 * s2) + mass[A] * bb * bb / (sb * sb))
    }
  }
  function pair(A: number, B: number) {
    const dx = cx[A] - cx[B], dy = cy[A] - cy[B], dz = cz[A] - cz[B]
    const need = Math.max(open[B] + bmax[A] + rmax[A], open[A] + bmax[B] + rmax[B])
    if (dx * dx + dy * dy + dz * dz > need * need) {
      if (symmetric) cellCell(A, B)
      else {cellBody(A, B); cellBody(B, A)}
      return
    }
    const la = leaf[A], lb = leaf[B]
    if (la && lb) direct(from[A], from[A] + size[A], from[B], from[B] + size[B], false)
    else if (!la && (lb || side[A] >= side[B])) for (let c = first[A], end = c + count[A]; c < end; c++) pair(c, B)
    else for (let c = first[B], end = c + count[B]; c < end; c++) pair(A, c)
  }
  function self(A: number) {
    if (leaf[A]) {direct(from[A], from[A] + size[A], 0, from[A] + size[A], true); return}
    for (let c = first[A], end = c + count[A]; c < end; c++) {
      self(c)
      for (let d = c + 1; d < end; d++) pair(c, d)
    }
  }
  self(0)
  if (C) {
    // Parents come before their children in node order: each child takes its parent's expansion shifted to its own
    // centre of mass, and each leaf's bodies read theirs.
    for (let node = 0; node < nodes; node++) {
      const o = 10 * node
      if (leaf[node]) {
        const c0x = C[o], c0y = C[o + 1], c0z = C[o + 2], xx = C[o + 3], xy = C[o + 4], xz = C[o + 5], yy = C[o + 6], yz = C[o + 7], zz = C[o + 8]
        const gx = cx[node], gy = cy[node], gz = cz[node], end = from[node] + size[node]
        for (let a = from[node]; a < end; a++) {
          const sx = px[a] - gx, sy = py[a] - gy, sz = pz[a] - gz
          qx[a] += c0x + xx * sx + xy * sy + xz * sz
          qy[a] += c0y + xy * sx + yy * sy + yz * sz
          if (three) qz[a] += c0z + xz * sx + yz * sy + zz * sz
          if (withBound) qb[a] += C[o + 9]
        }
        continue
      }
      for (let child = first[node], end = child + count[node]; child < end; child++) {
        const k = 10 * child, sx = cx[child] - cx[node], sy = cy[child] - cy[node], sz = cz[child] - cz[node]
        C[k] += C[o] + C[o + 3] * sx + C[o + 4] * sy + C[o + 5] * sz
        C[k + 1] += C[o + 1] + C[o + 4] * sx + C[o + 6] * sy + C[o + 7] * sz
        C[k + 2] += C[o + 2] + C[o + 5] * sx + C[o + 7] * sy + C[o + 8] * sz
        for (let e = 3; e < 10; e++) C[k + e] += C[o + e]
      }
    }
  }
  for (let c = 0; c < n; c++) {
    const i = perm[c]
    ax[i] += qx[c]; ay[i] += qy[c]
    if (az) az[i] += qz[c]
    if (bound) bound[i] += qb[c]
  }
}
