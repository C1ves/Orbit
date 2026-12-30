import { test } from 'node:test'
import assert from 'node:assert/strict'
import { budget } from '../deploy/build.mjs'
import { bridgeGateway, originsFor, siteResolver, trustedProxies } from '../apps/api/src/deployment.ts'

test('source builds follow current memory and CPU limits and stop before an unsafe build', () => {
  const resources = (mib, cpus = 8, host = 8192) => budget(mib * 2 ** 20, cpus, host * 2 ** 20)
  assert.throws(() => resources(4096, 2, 568), /640 MiB/)
  assert.throws(() => resources(639, 2, 639), /640 MiB/)
  assert.throws(() => resources(447), /448 MiB/)
  assert.deepEqual(resources(448), { free: 448, workers: 1, heap: 128, sockets: 3 })
  assert.deepEqual(resources(4096, 4, 640), { free: 640, workers: 1, heap: 128, sockets: 3 })
  assert.equal(resources(1200).workers, 2)
  assert.equal(resources(2600).workers, 4)
  assert.equal(resources(8200, 1).workers, 1)
  assert.equal(resources(128000, 64).heap, 2048)
  assert.equal(resources(128000, 64).workers, 8)
})

test('native development and Compose listen on their independently configured origins', () => {
  assert.deepEqual(originsFor({ PORT: '4311', WEB_PORT: '5700' }), [
    'http://127.0.0.1:4311',
    'http://localhost:4311',
    'http://127.0.0.1:5700',
    'http://localhost:5700',
  ])
  const compose = { ORBIT_KEYS_DIR: '/run/orbit/keys' }
  assert.deepEqual(originsFor(compose), ['http://127.0.0.1:4380', 'http://localhost:4380'])
  assert.deepEqual(originsFor({ ...compose, ORBIT_PORT: '80' }), [
    'http://127.0.0.1',
    'http://localhost',
  ])
  assert.deepEqual(originsFor({ ...compose, ORBIT_PORT: '8079' }), [
    'http://127.0.0.1:8079',
    'http://localhost:8079',
  ])
  assert.deepEqual(originsFor({ ...compose, ORBIT_ORIGIN: 'http://Team.example.org:8080/' }), [
    'http://team.example.org:8080',
  ])
  assert.deepEqual(originsFor({ ...compose, ORBIT_ORIGIN: 'https://Team.example.org:9443/' }), [
    'https://team.example.org:9443',
  ])
  assert.deepEqual(originsFor({ ...compose, ORBIT_ORIGIN: 'https://192.0.2.1:443' }), [
    'https://192.0.2.1',
  ])
  for (const address of [
    'https://',
    'https://user@example.org',
    'https://example.org/#a',
    'https://example.org?x',
    'https://example.org/path',
    'https://example.org/../',
    'https://example.org\\path',
    'http://0.0.0.0:4380',
    'http://example.org:0',
    'ftp://example.org',
    '*',
  ])
    assert.throws(() => originsFor({ ...compose, ORBIT_ORIGIN: address }), /ORBIT_ORIGIN/)
  for (const port of ['0', '65536', '-1', '4.2', '30:50'])
    assert.throws(() => originsFor({ ...compose, ORBIT_PORT: port }), /端口/)
})

test('host auto-detection is limited to literal addresses on the published HTTP port', () => {
  const settings = { ORBIT_KEYS_DIR: '/run/orbit/keys' }
  const site = (env) => siteResolver(originsFor(env), env)
  const local = site(settings)
  const exposed = { ...settings, ORBIT_HOST: '0.0.0.0' }
  const direct = site(exposed)
  for (const host of ['localhost:4380', '127.0.0.1:4380']) {
    assert.equal(local({ protocol: 'http', host }), 'http://' + host)
    assert.equal(direct({ protocol: 'http', host }), 'http://' + host)
  }
  for (const host of ['192.168.1.12:4380', '203.0.113.85:4380']) {
    assert.equal(local({ protocol: 'http', host }), undefined)
    assert.equal(direct({ protocol: 'http', host }), 'http://' + host)
    assert.equal(direct({ protocol: 'https', host }), undefined)
  }
  for (const host of [
    'unconfigured.example:4380',
    '127.0.0.1:4310',
    '192.168.1.12',
    '192.168.1.12:4380/path',
    '10.0.0.2:4380,localhost:4380',
    '0.0.0.0:4380',
    '127.1:4380',
    '127.0.0.1:4380@another.example',
  ]) {
    assert.equal(direct({ protocol: 'http', host }), undefined)
  }
  const standardPort = site({ ...exposed, ORBIT_PORT: '80' })
  assert.equal(standardPort({ protocol: 'http', host: '10.0.0.5:80' }), 'http://10.0.0.5')
  assert.equal(standardPort({ protocol: 'http', host: '10.0.0.5' }), 'http://10.0.0.5')
  assert.throws(() => originsFor({ ...settings, ORBIT_HOST: 'invalid' }), /ORBIT_HOST/)
  assert.equal(trustedProxies({ ...exposed, ORBIT_TRUST_PROXY: '10.0.0.1' }), false)
})

test('fixed public origins only accept their own protocol and authority', () => {
  const env = { ORBIT_KEYS_DIR: '/run/orbit/keys', ORBIT_HOST: '0.0.0.0' }
  for (const protocol of ['http', 'https']) {
    const host = 'team.example:8888'
    const settings = { ...env, ORBIT_ORIGIN: protocol + '://' + host }
    const site = siteResolver(originsFor(settings), settings)
    assert.equal(site({ protocol, host }), settings.ORBIT_ORIGIN)
    assert.equal(site({ protocol, host: '127.0.0.1:4380' }), undefined)
    assert.equal(site({ protocol, host: '192.168.1.12:4380' }), undefined)
    assert.equal(site({ protocol: protocol === 'http' ? 'https' : 'http', host }), undefined)
    if (protocol === 'https') assert.throws(() => trustedProxies(settings), /ORBIT_TRUST_PROXY/)
    else assert.equal(trustedProxies(settings), false)
    assert.deepEqual(trustedProxies({ ...settings, ORBIT_TRUST_PROXY: '172.20.0.2' }), ['172.20.0.2'])
  }
})

test('Vite preserves the browser host for API, WebSocket and Agent discovery', async () => {
  const { default: configure } = await import('../apps/web/vite.config.ts')
  const { proxy } = configure({ command: 'serve', mode: 'development' }).server
  for (const path of ['/api', '/collab', '/AGENT.md', '/openapi.json']) {
    const key = Object.keys(proxy).find((key) => new RegExp(key).test(path))
    assert.equal(proxy[key]?.changeOrigin, false, path)
  }
})

test('use the actual default gateway instead of a fixed Docker subnet', () => {
  const routes = [
    'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT',
    'eth1 0014AC01 00000000 0001 0 0 0 00FFFFFF 0 0 0',
    'eth0 00000000 0120420A 0003 0 0 0 00000000 0 0 0',
  ]
  assert.equal(bridgeGateway(routes.join('\n')), '10.66.32.1')
  assert.equal(bridgeGateway(routes.slice(0, 2).join('\n')), undefined)
  assert.equal(bridgeGateway('eth0 00000000 00000000 0001'), undefined)
})
