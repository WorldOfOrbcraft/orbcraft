import {expect, test} from '@playwright/test'

test('class selector renders terrain, gas and every non-spherical shape in one canvas', async ({page}) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/stellaris.html')
  const body = page.getByRole('combobox', {name: '天体', exact: true})
  const canvas = page.locator('canvas')
  await expect(body.locator('option')).toHaveCount(53)
  for (const id of ['pc_ocean', 'pc_gas_giant', 'pc_ark', 'pc_habitat_shielded', 'pc_astral_scar',
    'pc_shattered', 'pc_asteroid', 'pc_ringworld_tech_damaged']) {
    await body.selectOption(id)
    await expect(canvas).toHaveAttribute('data-rendered', id, {timeout: 25_000})
  }
  await expect(canvas).toHaveCount(1)
  expect(errors).toEqual([])
})
