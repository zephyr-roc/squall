import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { parse } from 'yaml'
import { localDB, migration } from '../scripts/local-db.js'
import { store } from '../server/store.js'
import { handle } from '../server/api.js'
import { uris } from './sample.js'

const key = () => randomBytes(32).toString('hex')
const env = { SQUALL_ADMIN_TOKEN: key(), SQUALL_DATA_KEY: key() }
let db,
  rpc,
  cookie = '',
  upstream,
  requests = 0
const base = 'https://squall.example.org'
const fetcher = async () => {
  requests++
  if (!upstream) throw Error('network down')
  return upstream
}
const call = (path, options = {}) => handle(new Request(base + path, options), env, { rpc, fetcher })
const post = (name, data = {}, headers = {}) =>
  call('/api/' + name, {
    method: 'POST',
    headers: {
      'x-squall': '1',
      'content-type': 'application/json',
      origin: base,
      cookie,
      ...headers,
    },
    body: JSON.stringify(data),
  })
async function api(name, data) {
  const res = await post(name, data)
  const body = await res.json()
  assert.equal(res.status, 200, body.error)
  return body
}
before(async () => {
  ;({ db, rpc } = await localDB())
  await db.exec(migration)
  const login = await post('login', { key: env.SQUALL_ADMIN_TOKEN })
  const header = login.headers.get('set-cookie')
  assert.match(header, /HttpOnly.*SameSite=Strict.*Secure/)
  cookie = header.split(';')[0]
})
after(() => db.close())
test('access boundaries, invalid links and disabled database clients', async () => {
  assert.equal((await post('list', {}, { cookie: '' })).status, 401)
  assert.equal((await post('list', {}, { origin: 'https://foreign.example' })).status, 403)
  assert.equal((await post('login', { key: 'wrong' })).status, 401)
  assert.equal((await call('/sub/' + 'x'.repeat(43))).status, 404)
  const { rows } = await db.query(
    "select has_function_privilege('anon','public.squall_read(jsonb)','execute') as anon_read,has_table_privilege('authenticated','squall_entries','select') as client_read"
  )
  assert.deepEqual(rows[0], { anon_read: false, client_read: false })
  assert.throws(() => store({}, rpc), /DATA_KEY/)
})
test('create, combine, publish, rotate, pause, resume and delete', async () => {
  upstream = uris[0] + '\n' + uris[1]
  const a = await api('source', {
    name: '上游',
    type: 'remote',
    input: 'https://upstream.example/secret-url',
    ttl: 5,
  })
  const b = await api('source', {
    name: '本地',
    type: 'file',
    input: JSON.stringify({
      outbounds: [
        {
          type: 'trojan',
          tag: 'Local',
          server: 'local.example',
          server_port: 443,
          password: 'test-secret',
          tls: { enabled: true },
        },
      ],
    }),
  })
  const c = await api('source', { name: '自建', type: 'manual', input: uris[2] })
  const profile = {
    name: '个人配置',
    rules: 'DOMAIN-SUFFIX,example.org,视频\nDOMAIN,ads.example,REJECT',
    fallback: '默认',
    groups: [
      { name: '默认', mode: 'select', picks: [{ id: a.id, keys: [a.nodes[0].key] }, { id: b.id }] },
      { name: '视频', mode: 'url-test', picks: [{ id: c.id }] },
    ],
  }
  const p = await api('profile', profile)
  assert.equal(p.enabled, true)
  const link = async () => (await api('link', p)).path
  const path = await link()
  assert.doesNotMatch(JSON.stringify(await api('list')), /secret-url|test-secret|\/sub\/|password|token/)
  assert.doesNotMatch(
    JSON.stringify((await db.query('select * from squall_entries')).rows),
    /secret-url|test-secret|local\.example/
  )
  await assert.rejects(store({ ...env, SQUALL_DATA_KEY: key() }, rpc).read(), /解密/)
  assert.equal((await post('remove', c)).status, 409)
  const res = await call(path)
  assert.match(res.headers.get('cache-control'), /no-store/)
  const yaml = await res.text()
  assert.doesNotMatch(yaml, /Singapore|secret-url/)
  assert.deepEqual(
    parse(yaml).proxies.map((p) => p.name),
    ['Tokyo', 'Local', '香港']
  )
  const json = await (await call(path, { headers: { 'user-agent': 'sing-box/1.13' } })).json()
  assert.equal(json.route.final, '默认')
  assert.equal(json.route.rules[1].action, 'reject')
  assert.equal((await call(path + '?format=sing-box', { method: 'HEAD' })).status, 200)
  assert.equal((await call(path + '?format=bad')).status, 400)
  assert.equal(requests, 1)
  const saved = await api('profile', { ...p, name: '更新' })
  assert.equal(await link(), path)
  assert.equal((await post('profile', p)).status, 409)
  const paused = await api('publish', { ...saved, change: 'pause' })
  assert.equal((await call(path)).status, 404)
  const resumed = await api('publish', { ...paused, change: 'resume' })
  assert.equal((await call(path)).status, 200)
  const rotated = await api('publish', { ...resumed, change: 'rotate' })
  assert.equal((await call(path)).status, 404)
  const fresh = await link()
  assert.notEqual(fresh, path)
  assert.equal((await call(fresh)).status, 200)
  await api('remove', rotated)
  assert.equal((await call(fresh)).status, 404)
  for (const s of [a, b, c]) await api('remove', s)
  assert.deepEqual((await api('list')).items, [])
})
test('cache TTL, credential rotation, stale fallback, backoff and hard expiry', async (t) => {
  const time = Date.now()
  const clock = t.mock.method(Date, 'now', () => time)
  requests = 0
  upstream = 'trojan://first@hk.example.org:443#HK'
  const a = await api('source', { name: 'A', type: 'remote', input: 'https://example.org', ttl: 5 })
  const p = await api('profile', {
    name: 'A',
    rules: '',
    fallback: 'HK',
    groups: [{ name: 'HK', mode: 'select', picks: [{ id: a.id, keys: [a.nodes[0].key] }] }],
  })
  const { path } = await api('link', p)
  upstream = 'trojan://second@hk.example.org:443#HK'
  clock.mock.mockImplementation(() => time + 310000)
  assert.match(await (await call(path)).text(), /second/)
  assert.equal(requests, 2)
  upstream = null
  clock.mock.mockImplementation(() => time + 620000)
  const stale = await call(path)
  assert.equal(stale.headers.get('x-squall-stale'), 'true')
  assert.match(await stale.text(), /second/)
  await call(path)
  assert.equal(requests, 3)
  clock.mock.mockImplementation(() => time + 4 * 86400000)
  assert.equal((await call(path)).status, 503)
})
