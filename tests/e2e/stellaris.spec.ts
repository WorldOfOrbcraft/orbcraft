import {expect, test} from '@playwright/test'

test('class selector renders terrain, gas and every non-spherical shape in one canvas', async ({page}) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/stellaris.html')
  const body = page.getByRole('combobox', {name: '天体', exact: true})
  const canvas = page.locator('canvas')
  await expect(body.locator('option')).toHaveCount(67)
  await canvas.evaluate(element => {
    const source = element as HTMLCanvasElement
    const sample = document.createElement('canvas')
    sample.width = sample.height = 64
    const ctx = sample.getContext('2d', {willReadFrequently: true})!
    new MutationObserver(() => {
      ctx.drawImage(source, 0, 0, 64, 64)
      const pixels = ctx.getImageData(0, 0, 64, 64).data
      let visible = 0
      for (let i = 4; i < pixels.length; i += 4) {
        if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i+1] - pixels[1]) + Math.abs(pixels[i+2] - pixels[2]) > 12) visible++
      }
      source.dataset.sampled = visible > 0 ? source.dataset.rendered : ''
    }).observe(source, {attributes: true, attributeFilter: ['data-rendered']})
  })
  for (const id of ['pc_ocean', 'pc_gas_giant', 'pc_ark', 'pc_habitat_shielded', 'pc_astral_scar',
    'pc_shattered', 'pc_asteroid', 'pc_ringworld_tech_damaged',
    'pc_b_star', 'pc_a_star', 'pc_f_star', 'pc_g_star', 'pc_k_star', 'pc_m_star', 'pc_m_giant_star', 'pc_t_star', 'pc_black_hole', 'pc_neutron_star', 'pc_pulsar', 'pc_toxoid_star', 'pc_rift_star', 'pc_protostar']) {
    await body.selectOption(id)
    await expect(canvas).toHaveAttribute('data-rendered', id, {timeout: 25_000})
    if (id !== 'pc_gas_giant') await expect(canvas).toHaveAttribute('data-sampled', id)
  }
  await expect(canvas).toHaveCount(1)
  expect(errors).toEqual([])
})
