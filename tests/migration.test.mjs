import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import * as Y from 'yjs'
import { fixture } from './fixture.mjs'
import { migrate, digest } from '../apps/api/src/db.ts'
import { checkSource } from '../apps/api/src/sources.ts'
import { search } from '../apps/api/src/search.ts'

test('a Windows migration ledger survives a Linux checkout without accepting edited SQL', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const original = await readFile(new URL('../apps/api/sql/009_security.sql', import.meta.url), 'utf8')
  const canonical = original.replaceAll('\r\n', '\n')
  const setDigest = (sql) =>
    f.db.query("UPDATE migrations SET digest=$1 WHERE name='009_security.sql'", [digest(sql)])
  for (const old of [canonical.replace(/\n$/, '\r\n'), canonical.replaceAll('\n', '\r\n')]) {
    await setDigest(old)
    await migrate(f.db)
    const { rows } = await f.db.query("SELECT digest FROM migrations WHERE name='009_security.sql'")
    assert.equal(rows[0].digest, digest(old))
  }
  await setDigest(canonical + 'SELECT 1;\n')
  await assert.rejects(migrate(f.db), /已执行的迁移被修改 009_security.sql/)
  await setDigest(canonical)
  await migrate(f.db)
  assert.equal((await f.db.query('SHOW statement_timeout')).rows[0].statement_timeout, '10s')
})

test('upgrade v004 Markdown, preserve snapshot bytes and live task anchors across two migrations', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  await f.db.query('CREATE SCHEMA legacy')
  const db = {
    connect: async () => {
      const c = await f.db.connect()
      await c.query('SET search_path TO legacy')
      return c
    },
  }
  const c = await db.connect()
  const sql = new URL('../apps/api/sql/', import.meta.url)
  const doc = new Y.Doc()
  const text = doc.getText('source')
  const body = '# 项目说明\n\n- [ ] 标注旧入口\n\n[^1]: 既有未识别标记'
  text.insert(0, body)
  const item = Y.createRelativePositionFromTypeIndex(text, body.indexOf('标注')).item
  const source = 'd-' + item.client + '-' + item.clock
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc))
  doc.destroy()
  try {
    await c.query(
      'CREATE TABLE migrations(name text PRIMARY KEY,digest text NOT NULL, applied timestamptz DEFAULT now())',
    )
    for (const file of (await readdir(sql)).sort().filter((n) => /^00[1-4]_/.test(n))) {
      const content = await readFile(new URL(file, sql), 'utf8')
      await c.query(content)
      await c.query('INSERT INTO migrations(name,digest) VALUES ($1,$2)', [file, digest(content)])
    }
    await c.query(
      "INSERT INTO users(name,password) VALUES('林夏','test');INSERT INTO projects(name,owner) VALUES('旧项目',1);INSERT INTO project_members VALUES(1,1);INSERT INTO tasks(project,num,title) VALUES(1,1,'入口');",
    )
    await c.query(
      "INSERT INTO resources(project,kind,name,snapshot) VALUES(1,'doc','旧文档',$1),(1,'canvas','旧画布',NULL)",
      [snapshot],
    )
    await c.query('INSERT INTO task_links VALUES(1,1,$1,1)', [source])
  } finally {
    c.release()
  }
  await migrate(db)
  await migrate(db)
  const client = await db.connect()
  try {
    const result = await client.query('SELECT * FROM document_versions')
    assert.equal(result.rowCount, 1)
    assert.equal(result.rows[0].kind, 'initial')
    assert.deepEqual(result.rows[0].authors, [])
    assert.deepEqual(result.rows[0].snapshot, snapshot)
    assert.deepEqual(
      (await client.query('SELECT snapshot FROM resources WHERE id=1')).rows[0].snapshot,
      snapshot,
    )
    assert.equal((await client.query('SELECT source FROM task_links')).rows[0].source, source)
    await checkSource(client, () => undefined, 1, { resource: 1, source, text: '标注旧入口' })
    const hits = await search(client, () => undefined, 1, '标注旧入口')
    assert.ok(hits.some((h) => h.kind === 'doc' && h.snippet.includes('标注旧入口')))
  } finally {
    client.release()
  }
})
