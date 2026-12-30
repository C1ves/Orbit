import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
import assert from 'node:assert/strict'
export async function recovery({ a, b, f, click, shot }) {
  await openDocument(a)
  await a.locator('.cm-content').waitFor()
  await openDocument(b)
  await b.locator('.cm-content').waitFor()
  await b.context().setOffline(true)
  await b.locator('.sync').filter({ hasText: /重连/ }).waitFor({ timeout: 10000 })
  await b.locator('.cm-content').focus()
  await b.keyboard.press('Control+End')
  await b.keyboard.insertText('\n离线修改')
  await b
    .locator('.sync')
    .filter({ hasText: /待同步/ })
    .waitFor()
  await shot(b, 'offline')
  await a.locator('.cm-content').focus()
  await a.keyboard.press('Control+Home')
  await a.keyboard.insertText('在线修改\n')
  await b.context().setOffline(false)
  await b
    .locator('article')
    .getByText(/在线修改/)
    .first()
    .waitFor({ timeout: 18000 })
  await a
    .locator('article')
    .getByText(/离线修改/)
    .first()
    .waitFor()
  await a.getByText('已保存', { exact: true }).waitFor()
  await f.db.query(
    `ALTER TABLE resources ADD CONSTRAINT test_storage_failure CHECK (revision < 0) NOT VALID`,
  )
  await a.locator('.cm-content').focus()
  await a.keyboard.press('Control+End')
  await a.keyboard.insertText('\n恢复写入')
  await a
    .locator('.sync')
    .filter({ hasText: /保存失败/ })
    .waitFor()
  await shot(a, 'storage-failure')
  await f.db.query('ALTER TABLE resources DROP CONSTRAINT test_storage_failure')
  await click(a, '重试')
  await a.getByText('已保存', { exact: true }).waitFor()
  await b.getByText('已保存', { exact: true }).waitFor()
  assert.equal(await readDoc(a), await readDoc(b))
  const expected = await readDoc(a)
  await a.close()
  await b.close()
  await f.restart()
  console.log('PASS offline merge, database write failure, retry, API and PostgreSQL restart')
  return expected
}
