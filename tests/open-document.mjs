// Exercise the folder and its actual document link in desktop, drawer and rail layouts.
export async function openDocument(page, name = '项目说明') {
  const trigger = page.getByRole('button', { name: '协作文档', exact: true }).first()
  await trigger.waitFor()
  // A restored route can expand the folder between reading its state and
  // sending input. ArrowRight opens a closed folder without closing an open one.
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.press('ArrowRight')
  const tree = page.getByRole('group', { name: '文档目录' })
  await tree.getByRole('button', { name, exact: true }).first().click()
  await page.locator('article .cm-content').first().waitFor()
}
