// Isolated WebGL2 check of the physical force response: a minimal sphere shader includes forceFieldShader, so the test
// does not depend on planetDiscs wiring. Runs with ORBCRAFT_DISC_WEBGL=1 in headless Chromium (SwiftShader, a
// software rasteriser: timings are relative, not device numbers). ORBCRAFT_DISC_FIELD_SHOTS=<dir> saves a PNG.
import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {join} from 'node:path'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

runWebGL('physical material response: state-driven motion, antimeridian, cost and release', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/discs/forceField.ts', 'src/simulation/forces.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const code = Object.fromEntries(await Promise.all(built.outputs.map(async o => [o.path.includes('forceField') ? 'field' : 'forces', await o.text()])))
  const browser = await chromium.launch({headless: true, args: ['--use-gl=angle', `--use-angle=${process.env.ORBCRAFT_DISC_ANGLE || 'swiftshader'}`, '--enable-unsafe-swiftshader']})
  try {
    const page = await browser.newPage({viewport: {width: 960, height: 640}})
    await page.setContent('<body style="margin:0;background:#05070f"><canvas width="960" height="640"></canvas></body>')
    const result = await page.evaluate(async ({field, forces}) => {
      const load = async (text: string) => {
        const url = URL.createObjectURL(new Blob([text], {type: 'text/javascript'}))
        try {return await import(url)} finally {URL.revokeObjectURL(url)}
      }
      const F = await load(field) as typeof import('../../src/gpu/discs/forceField')
      const P = await load(forces) as typeof import('../../src/simulation/forces')
      const canvas = document.querySelector('canvas')!
      const gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true})!
      let liveTextures = 0
      const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl)
      gl.createTexture = () => {liveTextures++; return create()}
      gl.deleteTexture = (t: WebGLTexture | null) => {if (t) liveTextures--; remove(t)}

      const fragment = (withField: boolean) => `#version 300 es
${withField ? '#define OC_FIELD 1' : ''}
precision highp float;
precision highp int;
uniform vec4 uTile; // centre px, radius px, angle
uniform int uBase;
out vec4 fragColor;
${F.forceFieldShader}
vec3 baseColor(vec3 n, int m, out float water) {
  float h = .5 + .22*sin(31.*n.x+13.*n.y)*cos(8.*n.z)+.18*sin(18.*n.z-11.*n.y);
  water = 0.0;
  if (m == 0) {water = 1.0 - smoothstep(.54, .56, h); return mix(vec3(.30,.42,.18) + .2 * h, vec3(.03,.16,.32) + .1 * h, water);}
  if (m == 1) return vec3(.42,.36,.30) * (.6 + .7 * h);
  if (m == 2) return mix(vec3(.62,.78,.90), vec3(.92,.97,1.0), h);
  if (m == 3) return mix(vec3(.10,.03,.02), vec3(.45,.10,.03), smoothstep(.4,.7,h));
  if (m == 4) {float b = .5 + .5 * sin(n.y * 22.0 + 3.0 * h); return mix(vec3(.55,.34,.20), vec3(.95,.84,.66), b);}
  return mix(vec3(1.0,.55,.18), vec3(1.0,.86,.45), h);
}
void main() {
  vec2 p = (gl_FragCoord.xy - uTile.xy) / uTile.z;
  float r = length(p);
  if (r >= 1.0) {fragColor = vec4(.02,.03,.06,1.0); return;}
  vec3 view = vec3(p, sqrt(1.0 - r * r));
  float c = cos(uTile.w), s = sin(uTile.w);
  vec3 n = vec3(c * view.x + s * view.z, view.y, c * view.z - s * view.x);
  vec3 sampleAt = n;
#ifdef OC_FIELD
  sampleAt = ocFieldWarp(n);
#endif
  float water;
  vec3 albedo = baseColor(sampleAt, uBase, water);
  float spec = 0., rough = .8;
  vec3 slope = vec3(0.);
#ifdef OC_FIELD
  ocFieldSurface(n,water,albedo,slope,spec,rough);
#endif
  vec3 perturbation = vec3(c*slope.x-s*slope.z,slope.y,c*slope.z+s*slope.x);
  float day = clamp(dot(normalize(view-perturbation), normalize(vec3(-.5,.45,.75))), 0.0, 1.0);
  vec3 lit = uBase == 5 ? albedo * (.55 + .45 * view.z) : albedo * (.16 + .9 * day);
#ifdef OC_FIELD
  ocFieldLight(n, view, water, lit);
#endif
  fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}`
      const probeFragment = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
${F.forceFieldShader}
void main() {
  float lon = gl_FragCoord.x < 1.0 ? 3.1414 : -3.1414;
  vec3 n = vec3(sin(lon), 0.0, cos(lon));
  fragColor = vec4(textureLod(ocFieldA, ocFUV(n), 0.0).z, 0.0, 0.0, 1.0);
}`
      const vertex = `#version 300 es
void main() {vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);}`
      const logs: string[] = []
      function compile(source: string) {
        const program = gl.createProgram()!
        for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, source]] as const) {
          const shader = gl.createShader(kind)!
          gl.shaderSource(shader, text)
          gl.compileShader(shader)
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) logs.push(gl.getShaderInfoLog(shader) ?? 'compile failed')
          gl.attachShader(program, shader)
        }
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) logs.push(gl.getProgramInfoLog(program) ?? 'link failed')
        return program
      }
      const withField = compile(fragment(true)), plain = compile(fragment(false))
      if (logs.length) return {logs}
      const vao = gl.createVertexArray()
      gl.bindVertexArray(vao)

      // A planet per material, each struck by gestures that suit it. The land mask gives the ocean world shores.
      const W = 256, H = 128
      const elevation = new Float32Array(W * H).map((_, i) => (i % W) > W * .62 ? 600 : -4000)
      const modes = ['ocean', 'rock', 'ice', 'magma', 'gas', 'star'] as const
      const scripts: Record<string, import('../../src/simulation/forces').PlanetForceEvent[]> = {
        ocean: [{kind: 'impact', lon: -10, lat: 8, radiusDeg: 6, strength: 1}, {kind: 'storm', lon: 25, lat: 18, radiusDeg: 11, strength: 1.2},
          {kind: 'tsunami', lon: -40, lat: -10, radiusDeg: 20, strength: 1, bearingDeg: 80}],
        rock: [{kind: 'impact', lon: -12, lat: 10, radiusDeg: 9, strength: 1.2}, {kind: 'rift', lon: 15, lat: -12, radiusDeg: 22, strength: 1, bearingDeg: 60},
          {kind: 'volcano', lon: 22, lat: 22, radiusDeg: 6, strength: 1}, {kind: 'quake', lon: 0, lat: 0, radiusDeg: 15, strength: 1}],
        ice: [{kind: 'impact', lon: 0, lat: 5, radiusDeg: 10, strength: 1}, {kind: 'quake', lon: 12, lat: -15, radiusDeg: 20, strength: 1.2, bearingDeg: 30},
          {kind: 'heat', lon: -20, lat: -20, radiusDeg: 8, strength: 1}],
        magma: [{kind: 'volcano', lon: -10, lat: 5, radiusDeg: 10, strength: 1.4}, {kind: 'storm', lon: 20, lat: -15, radiusDeg: 14, strength: 1},
          {kind: 'impact', lon: 15, lat: 25, radiusDeg: 7, strength: 1}],
        gas: [{kind: 'storm', lon: -15, lat: 15, radiusDeg: 12, strength: 1.4}, {kind: 'storm', lon: 25, lat: -22, radiusDeg: 9, strength: .9, spin: -1},
          {kind: 'impact', lon: 15, lat: 30, radiusDeg: 6, strength: 1}],
        star: [{kind: 'heat', lon: -20, lat: 10, radiusDeg: 10, strength: 1.2}, {kind: 'storm', lon: 20, lat: -10, radiusDeg: 13, strength: 1.2},
          {kind: 'impact', lon: 10, lat: 28, radiusDeg: 8, strength: 1}, {kind: 'quake', lon: -5, lat: -25, radiusDeg: 12, strength: 1}],
      }
      const planets = modes.map(mode => {
        const f = P.createAdvectedForces({material:mode, width: W, height: H, elevation: mode === 'ocean' ? elevation : undefined})
        for (const event of scripts[mode]) f.apply(event)
        for (let i = 0; i < 24; i++) f.step(1 / 30)
        return f
      })
      const binding = F.createForceFieldBinding(gl, {maxEntries: 6})
      const tiles = modes.map((_, i) => [160 + 320 * (i % 3), 640 - 160 - 320 * Math.floor(i / 3), 148, 0] as const)

      function draw(program: WebGLProgram, seconds: number, forces: import('../../src/simulation/forces').ForceFrame[] = planets, base = -1) {
        gl.useProgram(program)
        gl.enable(gl.SCISSOR_TEST)
        const loc = gl.getUniformLocation(program, 'uTile'), baseLoc = gl.getUniformLocation(program, 'uBase')
        modes.forEach((mode, i) => {
          const [x, y, r, a] = tiles[i]
          gl.viewport(0, 0, canvas.width, canvas.height)
          gl.scissor(x - 160, y - 160, 320, 320)
          gl.uniform4f(loc, x, y, r, a)
          gl.uniform1i(baseLoc, base < 0 ? i : base)
          if (program === withField) binding.bind(program, forces[i], mode, seconds)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
        })
        gl.disable(gl.SCISSOR_TEST)
      }
      function pixels() {
        const data = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      function tileDelta(a: Uint8Array, b: Uint8Array, i: number) {
        const [cx, cy, r] = tiles[i]
        let sum = 0, changed = 0, count = 0
        for (let y = cy - r; y < cy + r; y++) for (let x = cx - r; x < cx + r; x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 >= (r - 2) ** 2) continue
          const o = (y * canvas.width + x) * 4
          const d = Math.max(Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2]))
          sum += d; changed += Number(d > 6); count++
        }
        return {mean: sum / count, changed: changed / count}
      }

      draw(plain, 1)
      const baseImage = pixels()
      draw(withField, 1)
      const fieldImage = pixels()
      const shot = canvas.toDataURL('image/png')
      const effect = modes.map((_, i) => tileDelta(baseImage, fieldImage, i))
      draw(withField, 1.35)
      const later = pixels()
      const motion = modes.map((_, i) => tileDelta(fieldImage, later, i))

      for (const f of planets) for (let j=0;j<6;j++) f.step(1/30)
      draw(withField, 1.35)
      const advanced = pixels()
      const evolved = modes.map((_,i)=>tileDelta(later,advanced,i))

      // Compare different responses to an identical rock field.
      draw(withField, 1, Array(6).fill(planets[1]), 1)
      const asMaterial = pixels()
      const kinds: number[] = []
      for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
        const [ix, iy, r] = tiles[i], [jx, jy] = tiles[j]
        let sum = 0, count = 0
        for (let y = -r + 2; y < r - 2; y++) for (let x = -r + 2; x < r - 2; x++) {
          if (x * x + y * y >= (r - 2) ** 2) continue
          const a = ((iy + y) * canvas.width + ix + x) * 4, b = ((jy + y) * canvas.width + jx + x) * 4
          sum += Math.abs(asMaterial[a] - asMaterial[b]) + Math.abs(asMaterial[a + 1] - asMaterial[b + 1]) + Math.abs(asMaterial[a + 2] - asMaterial[b + 2])
          count++
        }
        kinds.push(sum / count / 3)
      }

      // Antimeridian: heat just east of +180 must reach both sides of the seam through bilinear filtering.
      const seam = P.createPlanetForces({width: 128, height: 64, material:'rock'})
      seam.apply({kind: 'heat', lon: 177.5, lat: 0, radiusDeg: 3, strength: 1})
      seam.step(1 / 60)
      const probe = compile(probeFragment)
      gl.useProgram(probe)
      binding.bind(probe, seam, 'rock', 0)
      gl.viewport(0, 0, 2, 1)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      const strip = new Uint8Array(8)
      gl.readPixels(0, 0, 2, 1, gl.RGBA, gl.UNSIGNED_BYTE, strip)
      const seamCpu = [seam.sample(179.99, 0)!.heat, seam.sample(-179.99, 0)!.heat]
      gl.viewport(0, 0, canvas.width, canvas.height)

      // Cost: plain frames, field frames with the planets evolving (pack + upload each frame), and quiet binds.
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
      const time = (frames: number, frame: (i: number) => void) => {
        frame(0); sync()
        const t0 = performance.now()
        for (let i = 1; i <= frames; i++) frame(i)
        sync()
        return (performance.now() - t0) / frames
      }
      const plainMs = time(12, i => draw(plain, 1 + i / 30))
      const fieldMs = time(12, i => draw(withField, 1 + i / 30))
      const before = binding.stats
      const evolvingMs = time(12, i => {for (const f of planets) f.step(1 / 30); draw(withField, 1 + i / 30)})
      const after = binding.stats
      gl.useProgram(withField)
      const q0 = performance.now()
      for (let i = 0; i < 600; i++) binding.bind(withField, planets[i % 6], modes[i % 6], 2)
      const quietBindMs = (performance.now() - q0) / 600

      // State and release: unit 0 binding, the active unit and unpack alignment survive; textures are bounded and freed.
      const marker = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, marker)
      gl.activeTexture(gl.TEXTURE2)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      for (const f of planets) f.step(1 / 30)
      draw(withField, 3)
      const state = {
        active: gl.getParameter(gl.ACTIVE_TEXTURE) === gl.TEXTURE2,
        alignment: gl.getParameter(gl.UNPACK_ALIGNMENT),
        unit0: (gl.activeTexture(gl.TEXTURE0), gl.getParameter(gl.TEXTURE_BINDING_2D) === marker),
        error: gl.getError(),
      }
      gl.deleteTexture(marker)
      const fieldTextures = binding.stats.textures
      // Render actual transferred frames. Fresh objects force every texture
      // to be rebound, then reuse them for an incremental update.
      const streams = planets.map(() => ({send: P.createForcePublisher(), receive: P.createForceReader()}))
      const transfer = () => streams.map(({send, receive}, i) => {
        const packet = send(planets[i], receive.recycle())
        return receive.read(structuredClone(packet, {transfer: P.forceTransfers(packet)}))
      })
      const parity = []
      for (let k = 0; k < 2; k++) {
        if (k) for (const f of planets) f.step(1 / 30)
        draw(withField, 3)
        const direct = pixels()
        draw(withField, 3, transfer())
        const transported = pixels()
        parity.push(transported.reduce((n, b, i) => n + Number(b !== direct[i]), 0))
      }
      const small = F.createForceFieldBinding(gl, {maxEntries: 2, maxWidth: 128})
      const big = P.createPlanetForces({width: 1024, height: 512})
      big.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 10, strength: 1})
      gl.useProgram(withField)
      for (const f of [...planets, big]) small.bind(withField, f, 'rock', 0)
      const capped = small.stats.textures
      small.dispose()
      binding.dispose()
      return {
        logs, shot, effect, motion, evolved, parity, kinds, seam: [strip[0] / 255, strip[4] / 255], seamCpu,
        plainMs, fieldMs, evolvingMs, quietBindMs, uploads: after.uploads - before.uploads, packs: after.packs - before.packs,
        state, fieldTextures, capped, liveTextures, stats: binding.stats, error: gl.getError(),
      }
    }, code)

    expect(result.logs).toEqual([])
    if (!('shot' in result)) return
    const shots = process.env.ORBCRAFT_DISC_FIELD_SHOTS
    if (shots) await Bun.write(join(shots, 'disc-field.png'), Buffer.from(result.shot!.split(',')[1], 'base64'))
    console.log(JSON.stringify({effect: result.effect, motion: result.motion, evolved: result.evolved, kinds: result.kinds, seam: result.seam, seamCpu: result.seamCpu,
      plainMs: result.plainMs, fieldMs: result.fieldMs, evolvingMs: result.evolvingMs, quietBindMs: result.quietBindMs,
      uploads: result.uploads, packs: result.packs, capped: result.capped}))

    // Local response, exact invariance while paused, then a moving front or transported gas.
    for (const e of result.effect!) {expect(e.mean).toBeGreaterThan(.4); expect(e.changed).toBeGreaterThan(.015)}
    for (const e of result.motion!) expect(e).toEqual({mean:0, changed:0})
    for (const i of [0,4,5]) expect(result.evolved![i].changed).toBeGreaterThan(.005)
    // Dry land in an ocean biome uses the same ground response as rock.
    expect(result.kinds![0]).toBe(0)
    for (const i of [1,2,3,4]) expect(result.kinds![i]).toBeGreaterThan(.01)
    // Seam: both sides read the same filtered value, matching the CPU bilinear sample.
    expect(result.seam![0]).toBeGreaterThan(.05)
    expect(Math.abs(result.seam![0] - result.seam![1])).toBeLessThan(2 / 255 + 1e-6)
    expect(Math.abs(result.seam![0] - result.seamCpu![0])).toBeLessThan(.03)
    // Evolving planets repack and upload; quiet binds stay cheap.
    expect(result.parity).toEqual([0, 0])
    expect(result.uploads).toBeGreaterThan(0)
    expect(result.quietBindMs).toBeLessThan(.5)
    expect(result.state).toEqual({active: true, alignment: 1, unit0: true, error: 0})
    // Two field textures per planet, plus the water plane of the one ocean planet (and of the default-ocean big grid).
    expect(result.fieldTextures).toBe(13)
    expect(result.capped).toBe(5)
    expect(result.stats!.textures).toBe(0)
    // Only the probe program's own resources and the test marker remain outside the bindings: all field textures freed.
    expect(result.liveTextures).toBe(0)
    expect(result.error).toBe(0)
  } finally {
    await browser.close()
  }
}, 120000)
