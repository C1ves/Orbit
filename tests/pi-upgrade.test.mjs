import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { digest, migrate } from '../apps/api/src/db.ts'
import { messagePage } from '../apps/api/src/pi/history.ts'
import { fixture } from './fixture.mjs'

test('v005 migration links only the owner’s actual operation UUIDs and leaves old replies intact', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  await f.db.query('CREATE SCHEMA old_chat')
  const db = {
    async connect() {
      const client = await f.db.connect()
      await client.query('SET search_path TO old_chat')
      return client
    },
  }
  const c = await db.connect()
  const docKey = randomUUID()
  const taskKey = randomUUID()
  const orphan = randomUUID()
  const reply = {
    scope: 'project',
    document: { key: docKey, title: '原题', content: '原文只供回看' },
    items: [
      { key: taskKey, title: '联系志愿者', acceptance: '原要求' },
      { key: orphan, title: '重复标题', acceptance: '不应匹配同名任务' },
    ],
  }
  try {
    const sql = new URL('../apps/api/sql/', import.meta.url)
    await c.query(
      'CREATE TABLE migrations(name text PRIMARY KEY,digest text NOT NULL, applied timestamptz DEFAULT now())',
    )
    for (const file of (await readdir(sql)).sort().filter((n) => /^00[1-5]_/.test(n))) {
      const content = await readFile(new URL(file, sql), 'utf8')
      await c.query(content)
      await c.query('INSERT INTO migrations(name,digest) VALUES ($1,$2)', [file, digest(content)])
    }
    await c.query(`
      INSERT INTO users(name,password) VALUES('甲','test'),('乙','test');
      INSERT INTO projects(name,owner) VALUES('旧项目',1),('另一项目',1);
      INSERT INTO project_members VALUES(1,1),(1,2),(2,1);
      INSERT INTO tasks(project,num,title,acceptance)
        VALUES(1,7,'联系五名志愿者','五名到场'),(1,8,'重复标题','另一任务'),(2,1,'重复标题','另一项目');
      INSERT INTO resources(project,kind,name)
        VALUES(1,'doc','已改名'),(1,'doc','重复标题'),(2,'doc','重复标题');
      INSERT INTO conversations(project,uid,title) VALUES (1,1,'甲的私聊'),(1,2,'乙的私聊');
      INSERT INTO ai_connections(name,chat,messages,enabled,secret)
        VALUES('旧接收方','https://protocol.orbit.test','',true,'legacy-encrypted-placeholder');
      INSERT INTO ai_models(name,connection,upstream,protocol,enabled,capabilities)
        VALUES('旧默认模型',1,'old-model','openai-completions',true,'{"basic":true}');
      UPDATE ai_settings SET mode='live',"defaultModel"=1;
      INSERT INTO ai_calls(uid,model,mode,skill,result) VALUES(1,1,'live','chat','成功');
      INSERT INTO chat_messages(thread,role,receiver,body) VALUES(1,'user','1:1','整理'),(1,'assistant','1:1','重复标题');
    `)
    await c.query(
      "INSERT INTO chat_messages(thread,role,receiver,body,data) VALUES(1,'assistant','1:1','答复',$1),(2,'assistant','1:1','答复',$1)",
      [reply],
    )
    await c.query(
      `INSERT INTO operation_keys(project,uid,operation,key,digest,result) VALUES
      (1,1,'resource',$1,'test','{"id":1}'),(1,1,'create',$2,'test','{"id":1}'),
      (1,2,'create',$3,'test','{"id":2}'),(2,1,'create',$3,'test','{"id":3}'),
      (1,1,'resource',$4,'test','{"id":2}')`,
      [docKey, taskKey, orphan, randomUUID()],
    )
  } finally {
    c.release()
  }
  await migrate(db)
  await migrate(db)
  const check = await db.connect()
  try {
    assert.equal(
      (
        await check.query(
          'SELECT count(*)::int AS n FROM project_pi WHERE mode=\'off\' AND "defaultModel" IS NULL',
        )
      ).rows[0].n,
      2,
    )
    for (const table of ['ai_connections', 'ai_models', 'ai_calls'])
      assert.deepEqual((await check.query('SELECT project FROM ' + table)).rows, [{ project: null }])
    assert.equal(
      (await check.query('SELECT secret FROM ai_connections')).rows[0].secret,
      'legacy-encrypted-placeholder',
    )
    assert.equal((await check.query('SELECT * FROM pi_receivers')).rowCount, 0)
    const { items } = await messagePage(check, 1, { limit: 30 })
    assert.equal(items.length, 3)
    assert.equal(items[1].outputs, undefined)
    assert.deepEqual(items[2].data, reply)
    assert.equal(items[2].outputs.length, 2)
    assert.deepEqual(
      items[2].outputs.find((o) => o.resource),
      { key: 'document', revision: 1, resource: 1, title: '已改名' },
    )
    assert.deepEqual(
      items[2].outputs.find((o) => o.task),
      {
        key: taskKey,
        revision: 1,
        task: 1,
        title: '联系五名志愿者',
        acceptance: '五名到场',
      },
    )
    const other = (await messagePage(check, 2, { limit: 30 })).items[0]
    assert.equal(other.outputs.length, 1)
    assert.equal(other.outputs[0].task, 2)
    await check.query('DELETE FROM conversations WHERE id=1')
    assert.equal((await check.query('SELECT * FROM chat_outputs')).rowCount, 1)
    assert.equal((await check.query('SELECT * FROM resources')).rowCount, 3)
    assert.equal((await check.query('SELECT * FROM tasks')).rowCount, 3)
  } finally {
    check.release()
  }
})
