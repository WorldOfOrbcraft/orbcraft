import {expect, test} from '@playwright/test'
import {openFixture, REACT_MAP_DEPS} from './server'

test('ThreeCanvas style props reach the live GPU globe and can be reset', async ({page}) => {
  const server = await openFixture(page, {script: '/tests/fixtures/terrain-style-028.tsx', deps: [...REACT_MAP_DEPS, 'three', 'earcut']})
  try {
    const canvas = page.locator('canvas[data-backend="three"]')
    await expect(canvas).toHaveAttribute('data-probe', /"gpu"/)
    const element = await canvas.elementHandle()
    const sample = async () => JSON.parse((await canvas.getAttribute('data-probe'))!) as {variant: string; gpu: number[]; cpu: number[] | null}
    const change = async (name: string) => {
      const previous = Number(await canvas.getAttribute('data-render-count'))
      await page.getByRole('button', {name, exact: true}).click()
      await expect.poll(async () => (await sample()).variant).toBe(name)
      expect(Number(await canvas.getAttribute('data-render-count'))).toBeGreaterThan(previous)
      return sample()
    }
    const compare = ({gpu, cpu}: Awaited<ReturnType<typeof sample>>) => {
      expect(gpu[3]).toBe(255)
      expect(Math.max(...gpu.slice(0, 3).map((value, i) => Math.abs(value - cpu![i])))).toBeLessThanOrEqual(2)
    }
    const defaults = await sample()
    expect(defaults.variant).toBe('defaults')
    compare(defaults)
    const named = await change('named palette')
    compare(named)
    expect(named.gpu).not.toEqual(defaults.gpu)
    const dry = await change('land only'), wet = await change('also underwater')
    compare(dry); compare(wet)
    expect(wet.gpu[0]).toBeLessThan(dry.gpu[0])
    compare(await change('default light'))
    const eastWest = await change('east-west')
    compare(eastWest)
    expect(eastWest.gpu).not.toEqual(wet.gpu)
    const gap = await change('east-west gap')
    compare(gap)
    // An absent west neighbour keeps neutral lighting, even when the clamp excludes 1.
    expect(gap.gpu).toEqual(dry.gpu)
    const oneSided = await change('one-sided gradient')
    compare(oneSided)
    expect(oneSided.gpu).not.toEqual(gap.gpu)
    const disabled = await change('hillshade off')
    compare(disabled)
    expect(disabled.gpu).toEqual(dry.gpu)
    compare(await change('land'))
    compare(await change('raised sea level'))
    expect((await change('defaults')).gpu).toEqual(defaults.gpu)
    const missing = await change('missing sample'), empty = await change('no grid')
    expect(missing.cpu).toEqual([0, 0, 0, 0])
    expect(missing.gpu).toEqual(empty.gpu)
    expect(empty.gpu[3]).toBe(255)
    expect(await canvas.evaluate((node, original) => node === original, element)).toBe(true)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})
