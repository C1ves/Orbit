// The project workspace has its own account menu and separate focus behavior.
export async function homeAccount(page, name) {
  const home = page.locator('.home')
  await home.getByRole('button', { name: '账号菜单', exact: true }).click()
  const actions = home.getByRole('group', { name: '账号操作', exact: true })
  await actions.getByRole('button', { name, exact: true }).click()
}
