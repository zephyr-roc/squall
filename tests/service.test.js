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

test('official Makers SDK sends the expected Data API requests to both cloud routes', async (t) => {
  const { onRequest: admin } = await import('../cloud-functions/api/[action].js')
  const { onRequest: feed } = await import('../cloud-functions/sub/[token].js')
  const config = {
    ...env,
    MY_PG_URL: 'https://tenant.example.org/rest/v1',
    MY_PG_SECRET_KEY: 'sk_' + key(),
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const req = new Request(input, options)
    assert.equal(req.headers.get('apikey'), config.MY_PG_SECRET_KEY)
    assert.equal(req.method, 'POST')
    const { q } = await req.json()
    const name = new URL(req.url).pathname.split('/').at(-1)
    assert.equal(req.url, 'https://tenant.example.org/rest/v1/rpc/' + name)
    calls.push(name)
    return Response.json(await rpc(name, q))
  })
  const make = async (action, body) => {
    const request = new Request(base + '/api/' + action, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-squall': '1' },
      body: JSON.stringify(body),
    })
    const res = await admin({ request, env: config })
    const data = await res.json()
    assert.equal(res.status, 200, data.error)
    return data
  }
  const s = await make('source', {
    name: '示例',
    type: 'file',
    input:
      'proxies:\n  - {type: trojan, name: Tokyo, server: example.org, port: 443, password: example}\nrules:\n  - DOMAIN,example.org,Japan',
  })
  const imported = await make('sourceRules', { id: s.id })
  assert.equal(imported.groups[0].name, 'Japan')
  const p = await make('profile', {
    name: '工作',
    fallback: 'DIRECT',
    groups: [{ name: 'Japan', mode: 'select', picks: [{ id: s.id }] }],
    rules: imported.groups[0].text,
  })
  const { path } = await make('link', { id: p.id })
  const res = await feed({ request: new Request(base + path), env: config })
  assert.equal(res.status, 200)
  assert.deepEqual(parse(await res.text()).rules, ['DOMAIN,example.org,Japan', 'MATCH,DIRECT'])
  assert.equal(calls.filter((name) => name === 'squall_write').length, 2)
  assert.ok(calls.includes('squall_read'))
})

test('rule links, profile references, user agent selection, binary re-upload and revocation', async () => {
  const data = {
    name: '影音规则',
    type: 'file',
    input: 'DOMAIN-SUFFIX,secret.example.org\nDOMAIN,video.example.net',
  }
  const set = await api('setSave', data)
  assert.equal((await post('setSave', data)).status, 409)
  assert.equal(set.count, 2)
  const mrs = await api('setExport', { id: set.id, format: 'mrs' })
  assert.equal(mrs.ext, 'mrs')
  assert.equal((await call(mrs.path)).status, 200)
  const binary = await api('setSave', { name: '副本', type: 'file', binary: true, input: mrs.base64 })
  assert.equal(binary.format, 'MRS · domain')
  assert.equal((await api('setInput', binary)).input, mrs.base64)
  const items = JSON.stringify((await api('list')).items.filter((i) => i.kind === 'ruleset'))
  assert.doesNotMatch(items, /token|secret.example.org|"rules":|"input":/)
  const source = await api('source', { name: '测试', type: 'manual', input: uris[0] })
  const p = await api('profile', {
    name: '绑定',
    fallback: 'DIRECT',
    groups: [{ name: '视频', mode: 'select', picks: [{ id: source.id }] }],
    rules: 'RULE-SET,影音规则,视频\nDOMAIN,ads.example,REJECT',
  })
  const { path } = await api('link', p)
  const clash = parse(await (await call(path)).text())
  assert.equal(clash['rule-providers']['影音规则'].url, base + mrs.path)
  assert.equal((await post('remove', set)).status, 409)
  for (const [minor, gen] of [
    [8, 1],
    [10, 2],
    [11, 3],
    [12, 3],
    [13, 4],
    [14, 5],
    [15, 5],
  ]) {
    const config = await (
      await call(path, { headers: { 'user-agent': 'sing-box/1.' + minor + '.1' } })
    ).json()
    const rule = config.route.rule_set[0]
    assert.ok(rule.url.endsWith('format=srs&sb=1.' + minor))
    assert.equal(Boolean(rule.http_client), minor >= 14)
    assert.equal(Boolean(rule.download_detour), minor < 14)
    assert.equal(config.route.rules[1].action, minor < 11 ? undefined : 'reject')
    assert.equal(
      config.outbounds.some((o) => o.type === 'block'),
      minor < 11
    )
    assert.equal(config.dns.servers[0].type, minor < 12 ? undefined : 'local')
    const result = await call(rule.url.slice(base.length))
    assert.equal(Buffer.from(await result.arrayBuffer())[3], gen)
  }
  const rotated = await api('setPublish', { ...set, change: 'rotate' })
  assert.equal((await call(mrs.path)).status, 404)
  const fresh = (await api('setExport', { id: set.id, format: 'srs', linkOnly: true, sb: 'auto' })).path
  assert.equal(
    Buffer.from(
      await (await call(fresh, { headers: { 'user-agent': 'sing-box/1.10.7' } })).arrayBuffer()
    )[3],
    2
  )
  const paused = await api('setPublish', { ...rotated, change: 'pause' })
  assert.equal((await call(fresh)).status, 404)
  assert.equal((await call(path)).status, 400)
  const resumed = await api('setPublish', { ...paused, change: 'resume' })
  assert.equal((await call(path)).status, 200)
  for (const item of [p, resumed, binary, source]) await api('remove', item)
})

test('scheduled and pull-through updates preserve a working rule set on failure or format drift', async (t) => {
  const start = Date.now()
  let now = start
  t.mock.method(Date, 'now', () => now)
  requests = 0
  upstream = Buffer.from('+.first.example.org')
  const item = await api('setSave', {
    name: '同步',
    type: 'remote',
    input: 'https://example.org/list',
    ttl: 5,
  })
  const { path } = await api('setExport', { id: item.id, format: 'text', linkOnly: true })
  const pull = async () => await (await call(path)).text()
  assert.match(await pull(), /first/)
  assert.equal(requests, 1)
  assert.equal((await call('/api/sync')).status, 405)
  now += 301000
  upstream = Buffer.from('+.second.example.org')
  const tick = () => call('/api/sync', { method: 'POST' })
  assert.equal((await tick()).status, 204)
  assert.match(await pull(), /second/)
  assert.equal(requests, 2)
  now += 301000
  assert.equal((await tick()).status, 204)
  assert.equal(requests, 2, 'shared Postgres schedule claim')
  upstream = Buffer.from('SRS\x03invalid')
  const response = await call(path)
  assert.equal(response.headers.get('x-squall-stale'), 'true')
  assert.match(await response.text(), /second/)
  assert.match(await pull(), /second/)
  assert.equal(requests, 3)
  now += 301000
  upstream = Buffer.from('192.0.2.0/24')
  assert.match(await pull(), /second/)
  assert.equal(requests, 4)
  now += 301000
  upstream = Buffer.from('+.third.example.org')
  assert.match(await pull(), /third/)
  assert.equal(requests, 5)
  upstream = null
  now += 3 * 86400000
  assert.equal((await call(path)).status, 503)
  assert.equal((await call(path)).status, 503)
})
