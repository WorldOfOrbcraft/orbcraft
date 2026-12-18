import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {discHeader, discNoise} from '../../src/gpu/discs/shaders'
import {naturalDetail} from '../../src/gpu/discs/naturalDetail'
import {discBedLevel, discNoiseSeed, type DiscBedOptions} from '../../src/gpu/discs/generatedBed'
import {gpuHash, gpuNoise} from '../../src/gpu/discs/terrainNoise'
import {locateOnPlanetDisc} from '../../src/gpu/discs/coordinates'

// Real WebGL2 (ANGLE on SwiftShader) against the CPU bed: run with ORBCRAFT_DISC_WEBGL=1.
const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

const W = 256, H = 128
// natural.ts's terrain for ocean and forest worlds, written against the shipped discNoise and naturalDetail GLSL.
const probe = discHeader(false, 'uniform float uUnit, uSea;\n') + discNoise + naturalDetail + `
void main() {
  float x = floor(gl_FragCoord.x), y = float(${H - 1}) - floor(gl_FragCoord.y);
  float lon = radians(-180.0 + (x + .5) * 360.0 / ${W}.0), lat = radians(90.0 - (y + .5) * 180.0 / ${H}.0);
  vec3 n = vec3(sin(lon) * cos(lat), sin(lat), cos(lon) * cos(lat));
  float toSphere = 3.3 * uState.w;
  vec3 offset = vec3(uState.x) * vec3(.021,.031,.017);
  vec3 p = n * toSphere + offset;
  vec3 q = p + .55 * vec3(noise(p * .8 + 3.1), noise(p * .8 - 7.7), noise(p * .8 + 12.9)) - .27;
  vec4 h = ndFbmD(q, uUnit);
  vec3 corner = vec3(x * 37.0 - 4000.0, y * 53.0 - 3000.0, x - 3.0 * y + 211.0);
  fragColor = vec4(h.x - uSea, hash(corner), noise(vec3(x * .173 - 20.0, y * .291 + 5.0, (x + y) * .057)), 1.0);
}`
const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);
}`

const worlds: DiscBedOptions[] = [
  {seed: 41, biome: 'ocean', width: W, height: H},
  {seed: 7, biome: 'forest', width: W, height: H, textureScale: 1.6},
  {seed: 0xdeadbeef, biome: 'ocean', width: W, height: H, textureScale: .6},
]

runWebGL('generated bed matches the WebGL2 natural terrain: hash, noise, level and sea/land', async () => {
  const browser = await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  try {
    const page = await browser.newPage()
    await page.setContent(`<canvas width="${W}" height="${H}"></canvas>`)
    const gpu = await page.evaluate(async ({vertex, probe, worlds, W, H}) => {
      const gl = document.querySelector('canvas')!.getContext('webgl2')!
      if (!gl.getExtension('EXT_color_buffer_float')) throw Error('float render targets unavailable')
      const compile = (type: number, source: string) => {
        const s = gl.createShader(type)!
        gl.shaderSource(s, source); gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? 'compile')
        return s
      }
      const program = gl.createProgram()!
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, probe))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) ?? 'link')
      const texture = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H)
      const fb = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      gl.viewport(0, 0, W, H)
      gl.useProgram(program)
      const out: number[][] = []
      for (const w of worlds) {
        gl.uniform4f(gl.getUniformLocation(program, 'uState'), w.noiseSeed, 0, 0, w.scale)
        gl.uniform1i(gl.getUniformLocation(program, 'uBiome'), w.biome)
        gl.uniform1f(gl.getUniformLocation(program, 'uUnit'), w.unit)
        gl.uniform1f(gl.getUniformLocation(program, 'uSea'), w.sea)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        const data = new Float32Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, data)
        out.push(Array.from(data))
      }
      return out
    }, {vertex, probe, W, H, worlds: worlds.map(w => {
      const scale = Math.min(8, Math.max(.1, w.textureScale ?? 1))
      return {noiseSeed: discNoiseSeed(w.seed), scale, biome: w.biome === 'ocean' ? 0 : 3, unit: 3.3 * scale * Math.PI / H, sea: w.biome === 'ocean' ? .535 : .455}
    })})

    const report: Record<string, number>[] = []
    worlds.forEach((world, k) => {
      const data = gpu[k]
      let levelSq = 0, hashWorst = 0, hashExact = 0, noiseWorst = 0, levelWorst = 0, flips = 0, nearCoast = 0, seamFlips = 0, poleFlips = 0
      for (let gy = 0; gy < H; gy++) for (let x = 0; x < W; x++) {
        const y = H - 1 - gy, o = (gy * W + x) * 4
        const level = discBedLevel(world, -180 + (x + .5) * 360 / W, 90 - (y + .5) * 180 / H)
        const hash = gpuHash(x * 37 - 4000, y * 53 - 3000, x - 3 * y + 211)
        const value = gpuNoise(x * .173 - 20, y * .291 + 5, (x + y) * .057)
        hashWorst = Math.max(hashWorst, Math.abs(data[o + 1] - hash))
        if (data[o + 1] === hash) hashExact++
        noiseWorst = Math.max(noiseWorst, Math.abs(data[o + 2] - value))
        levelWorst = Math.max(levelWorst, Math.abs(data[o] - level))
        levelSq += (data[o] - level) ** 2
        if (Math.sign(data[o]) !== Math.sign(level)) {
          flips++
          if (x === 0 || x === W - 1) seamFlips++
          if (y === 0 || y === H - 1) poleFlips++
        }
        if (Math.abs(level) < 1e-3) nearCoast++
      }
      report.push({hashWorst, hashExact: hashExact / (W * H), noiseWorst, levelWorst, levelRms: Math.sqrt(levelSq / (W * H)), flips, nearCoast, seamFlips, poleFlips})
      // Float32 hash: identical but for rare fused or reordered operations (ulp of a product near 2e4, ~2e-3).
      expect(hashExact / (W * H)).toBeGreaterThan(.97)
      expect(hashWorst).toBeLessThan(4e-3)
      expect(noiseWorst).toBeLessThan(4e-3)
      // Terrain level: float32 positions on the GPU against doubles here.
      expect(levelWorst).toBeLessThan(4e-3)
      expect(Math.sqrt(levelSq / (W * H))).toBeLessThan(5e-4)
      // Sea and land agree everywhere but in cells within the level error of the coast.
      expect(flips).toBeLessThanOrEqual(nearCoast)
      expect(flips / (W * H)).toBeLessThan(.002)
      expect(seamFlips + poleFlips).toBeLessThanOrEqual(2)
    })
    console.log('disc bed vs WebGL2 probe', JSON.stringify(report))

    // End to end: the shipped natural program's drawn sea and land under the bed's sign.
    const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
    expect(built.success).toBe(true)
    const code = await built.outputs[0].text()
    const R = 220, size = 480
    await page.setViewportSize({width: size, height: size})
    await page.setContent(`<body style="margin:0;background:#000"><canvas width="${size}" height="${size}"></canvas></body>`)
    const rendered: {seed: number, biome: 'ocean' | 'forest', angle: number}[] = [{seed: 41, biome: 'ocean', angle: .3}, {seed: 7, biome: 'forest', angle: 2.9}]
    // Forest land takes uColor, so its palette is warm: blue then reads as sea on both worlds.
    for (const world of rendered) {
      const pixels = await page.evaluate(async ({code, world, R, size}) => {
        const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
        const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
        const canvas = document.querySelector('canvas')!
        const app = createPlanetDiscs(canvas)!
        const disc = {x: size / 2, y: size / 2, radius: R, seed: world.seed, angle: world.angle, biome: world.biome, natural: true, atmosphere: 0,
          ...world.biome === 'ocean' ? {color: '#2060d0', accent: '#70c060', shadow: '#102040'} : {color: '#c08040', accent: '#e0b070', shadow: '#402010'},
          light: [0, 0, 1]} as import('../../src/gpu/planetDiscs').PlanetDisc
        app.render([disc], 0)
        for (let i = 0; i < 600 && app.pending(); i++) { await new Promise(r => setTimeout(r, 25)); app.render([disc], 0) }
        const gl = canvas.getContext('webgl2')!
        const data = new Uint8Array(size * size * 4)
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return Array.from(data)
      }, {code, world, R, size})
      // Compare the inner disc, where the pixel footprint is within ~20% of the bed's cell (H matched to 1 / R).
      const options: DiscBedOptions = {seed: world.seed, biome: world.biome, width: 2 * Math.round(Math.PI * R), height: Math.round(Math.PI * R)}
      const disc = {x: size / 2, y: size / 2, radius: R, angle: world.angle}
      let compared = 0, agree = 0, rawCompared = 0, rawAgree = 0
      for (let py = 0; py < size; py += 2) for (let px = 0; px < size; px += 2) {
        const dx = (px + .5 - size / 2) / R, dy = (py + .5 - size / 2) / R
        if (dx * dx + dy * dy > .55 * .55) continue
        const at = locateOnPlanetDisc(disc, px + .5, py + .5)!
        if (Math.abs(at.lat) > 55) continue // ice caps paint over both
        const o = ((size - 1 - py) * size + px) * 4
        const [r, g, b] = [pixels[o], pixels[o + 1], pixels[o + 2]]
        const drawnSea = b > r // every land colour of these palettes (dry, lush, rock) is warmer than it is blue
        const level = discBedLevel(options, at.lon, at.lat)
        rawCompared++
        if (drawnSea === level < 0) rawAgree++
        if (Math.abs(level) < .01) continue // the drawn coast blends over the pixel's level spread
        compared++
        if (drawnSea === level < 0) agree++
      }
      console.log('natural disc vs bed', world.biome, {compared, agree: agree / compared, rawCompared, rawAgree: rawAgree / rawCompared})
      expect(compared).toBeGreaterThan(5000)
      expect(agree / compared).toBeGreaterThan(.99)
      expect(rawAgree / rawCompared).toBeGreaterThan(.95)
    }
  } finally {
    await browser.close()
  }
}, 240000)
