import {expect, test} from 'bun:test'
import {naturalFragment} from '../../src/gpu/discs/natural'
import {NATURAL_DETAIL_OCTAVES} from '../../src/gpu/discs/naturalDetail'
import {globeSampler} from '../../src/gpu/globeSampler'
import {DETAIL_BODIES, inPage, openDetailPage} from '../../tools/perf/disc-detail'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

test('natural detail is filtered by an analytic footprint, bounded, and keeps the material contracts', () => {
  for (const [strokes, field] of [[false, false], [true, false], [false, true], [true, true]]) {
    const source = naturalFragment(strokes, field)
    // The footprint is set before the material samples anything, from the sphere projection: no screen
    // derivatives, so it holds inside branches and in software rasterizers.
    // The surface camera uses the projected radius at the ray hit; orthographic retains the disc radius.
    expect(source).toContain('float localScale = uLens.z>0. ? uLens.z / max(.00001,ocAlong-depthView) : uDisc.z;')
    expect(source).toContain('ndSetFootprint(localScale, depth);')
    expect(source.indexOf('ndSetFootprint(localScale')).toBeLessThan(source.indexOf('naturalMaterial(sampleAt'))
    // Only the registered colour, cloud and slope samplers take screen derivatives, to
    // choose texture mips across the date line. Include shared noise here.
    let procedural = source
    for (const slot of ['surfaceImage','cloudImage','discRelief'] as const) {
      const sampler = globeSampler(slot)
      expect(procedural).toContain(sampler)
      procedural = procedural.replace(sampler,'')
    }
    expect(procedural).not.toMatch(/\b(?:dFdx|dFdy|fwidth)\b/)
    expect(source).toContain(`const int ND_OCTAVES = ${NATURAL_DETAIL_OCTAVES};`)
    // Field warp and pitch reach the material and lighting as before; strokes still lift clouds.
    expect(source).toContain(field ? 'vec3 sampleAt = ocFieldWarp(n);' : 'vec3 sampleAt = n;')
    expect(source).toContain('vec3 world = ocWorld(view);')
    expect(source).toMatch(/uPitch\.x\*world\.y\s*\+\s*uPitch\.y\*world\.z/)
    for (const ray of ['world','ocWorld(ocEye)','ocWorld(light)']) expect(source).toContain('ocBodyRay(' + ray + ',c,s)')
    if (field) {
      expect(source).toContain('float muView = clamp(dot(view, ocEye), 0.0, 1.0);')
      expect(source).toContain('ocFTransmittedLight(n, groundTransmission, lit);')
      expect(source).toContain('groundTransmission*=transmitted')
      expect(source.indexOf('ocFTransmittedLight(n, groundTransmission, lit)')).toBeGreaterThan(source.indexOf('lit=ocCloudFilmLayer('))
    }
    if (strokes) expect(source).toContain('cloud *= 1.0 - .7 * layer.a;')
  }
  // One inlined copy of each heavy sum keeps the D3D compile near the fixed-octave material's.
  const plain = naturalFragment(false)
  const calls = (name: string) => plain.match(new RegExp(`\\b${name}\\(`, 'g'))!.length - 1
  expect(calls('ndFbmD')).toBe(2)
  expect(calls('ndRidgeD')).toBe(1)
  expect(calls('craterOctave')).toBe(1)
  expect(NATURAL_DETAIL_OCTAVES).toBeLessThanOrEqual(12)
})

runWebGL('natural detail in Chromium: continuous with size, steady while turning, unbiased, detailed close up, aligned', async () => {
  const {browser, page} = await openDetailPage({software: true, forces: true})
  try {
    const radii = Array.from({length: 20}, (_, i) => 30 * 1.12 ** i)
    // Close-up fine structure (mean |Laplacian| of luma); the fixed-octave material held 0.4 to 1.2 here.
    const closeFloor: Record<string, number> = {ocean: 2, metal: 1.2, ice: 1.2, gas: 1}
    const report: Record<string, unknown> = {}
    for (const name of ['ocean', 'gas', 'metal', 'ice']) {
      const body = DETAIL_BODIES[name]
      const {spike} = await inPage(page, 'sweep', 'current', body, radii)
      const turning = await inPage(page, 'aliasing', 'current', body, 64, 3)
      const near = await page.evaluate(([body]) => (window as any).discDetail.closeUp('current', body, 1800, 192)
        .then((r: {energy: number}) => r.energy), [body] as const) as number
      report[name] = {spike, ...turning, near}
      console.log(name, JSON.stringify(report[name]))
      // No octave pops: no change between radii 12% apart stands far above the changes beside it.
      expect(spike).toBeLessThan(2.2)
      // Turning a third of a pixel leaves no more unexplained change than a 4x4 supersampled render does.
      expect(turning.shimmer).toBeLessThan(1.2 * turning.shimmerReference + .05)
      // Filtering keeps the average: the 1x render matches the supersampled one in mean luma.
      expect(Math.abs(turning.bias)).toBeLessThan(3)
      expect(near).toBeGreaterThan(closeFloor[name])
    }

    // A stroke and a force-field heat spot at one lon/lat land on the projected pixel with pitch, far and close.
    const aligned = await page.evaluate(async ([body]) => {
      const D = (window as any).discDetail, makeForces = (window as any).discForces
      const lon = 31, lat = 24, DEG = Math.PI / 180
      const project = (d: {x: number, y: number, radius: number, angle: number, pitch: number}) => {
        const n = [Math.sin(lon * DEG) * Math.cos(lat * DEG), Math.sin(lat * DEG), Math.cos(lon * DEG) * Math.cos(lat * DEG)]
        const c = Math.cos(d.angle), s = Math.sin(d.angle), cp = Math.cos(d.pitch), sp = Math.sin(d.pitch)
        const x = c * n[0] - s * n[2], z = s * n[0] + c * n[2]
        return [x, -(cp * n[1] - sp * z), sp * n[1] + cp * z]
      }
      function centroid(a: Uint8ClampedArray, b: Uint8ClampedArray, size: number) {
        let sx = 0, sy = 0, sw = 0
        for (let i = 0; i < a.length; i += 4) {
          const w = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
          if (w < 8) continue
          sx += w * ((i / 4) % size + .5)
          sy += w * (Math.floor(i / 4 / size) + .5)
          sw += w
        }
        return sw ? [sx / sw, sy / sw] : [NaN, NaN]
      }
      const out = []
      for (const [radius, size, texture, spot] of [[110, 240, 256, 7], [1400, 256, 1024, 2.2]]) {
        // Heat is occluded by water. Use an exposed solid for a measurable registration target.
        const forces = makeForces({material: 'rock', width: texture, height: texture / 2})
        forces.apply({kind: 'heat', lon, lat, radiusDeg: spot, strength: 3})
        const disc = {...body, angle: .8, pitch: .5, radius, x: 0, y: 0}
        const [px, py, depth] = project(disc)
        disc.x = size / 2 - radius * px
        disc.y = size / 2 - radius * py
        const base = await D.frame('current', size, size, [disc])
        const painted = await D.frame('current', size, size, [{...disc, strokes: [{lon, lat, radius: spot * DEG * .6, color: '#ff00ff', strength: 1, mode: 'paint'}]}])
        const heated = await D.frame('current', size, size, [{...disc, field: {forces, mode: 'rock', seconds: 1}}])
        out.push({radius, depth, stroke: centroid(base, painted, size), field: centroid(base, heated, size), target: [size / 2, size / 2]})
      }
      return out
    }, [{...DETAIL_BODIES.metal, atmosphere: 0}] as const)
    const coast = await page.evaluate(async body => {
      const D = (window as any).discDetail, makeForces = (window as any).discForces
      // Hold the solver field fixed to isolate thermal transmission across the observed coast.
      async function red(color: string, heat: number) {
        const surfaceImage=document.createElement('canvas')
        surfaceImage.width=16; surfaceImage.height=8
        const ctx=surfaceImage.getContext('2d')!
        ctx.fillStyle=color; ctx.fillRect(0,0,16,8)
        const forces=makeForces({width:32,height:16,material:'ocean'})
        forces.heat.fill(heat)
        const pixels=await D.frame('current',240,240,[{...body,x:120,y:120,radius:110,atmosphere:0,
          light:[0,0,-1],surfaceImage,opaqueSurface:true,field:{mode:'ocean',forces,seconds:0}}])
        return pixels[4*(120*240+120)] as number
      }
      return {sea:await red('#0c2873',1)-await red('#0c2873',0), land:await red('#5a551e',1)-await red('#5a551e',0)}
    }, DETAIL_BODIES.ocean)
    report.coast = coast
    expect(coast.land).toBeGreaterThan(30)
    expect(coast.sea).toBe(0)
    report.aligned = aligned
    console.log(JSON.stringify(report))
    for (const {radius, depth, stroke, field, target} of aligned) {
      expect(depth).toBeGreaterThan(.5)
      const tolerance = radius > 500 ? 3 : 1.5
      expect(Math.hypot(stroke[0] - target[0], stroke[1] - target[1])).toBeLessThan(tolerance)
      // The field is a sampled texture, so its spot is allowed a texel of slack.
      expect(Math.hypot(field[0] - target[0], field[1] - target[1])).toBeLessThan(radius > 500 ? 9 : 3)
    }
  } finally {
    await browser.close()
  }
}, 900_000)
