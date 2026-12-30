// Use the same keyboard or pointer path as the real combobox.
export async function select(page, label, optionLabel) {
  const button = page.getByRole('combobox', { name: label, exact: true })
  await button.click()
  if (optionLabel === undefined) {
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  } else {
    await page.getByRole('option', { name: optionLabel, exact: true }).click()
  }
}

export async function settingsSection(page, name) {
  await page.locator('.setup-section').waitFor()
  if (await page.getByRole('combobox', { name: '选择设置分区' }).isVisible())
    await select(page, '选择设置分区', name)
  else
    await page
      .getByRole('navigation', { name: '项目设置分区' })
      .getByRole('button', { name, exact: true })
      .click()
  await page.locator('.setup-section h2').filter({ hasText: name }).waitFor({ state: 'attached' })
}
