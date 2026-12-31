import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { parseSet, exportSet } from '../server/sets/convert.js'
import { generation, minorFor, writeSRS, readSRS } from '../server/sets/srs.js'
import { writeTrie, Writer } from '../server/sets/binary.js'
const setOf = (...rules) => parseSet(JSON.stringify({ version: 5, rules }))
const textOf = async (set) => (await exportSet(set, 'text')).data.split('\n').sort()
const through = async (set, format, minor) => parseSet((await exportSet(set, format, minor)).data)
test('MRS → SRS v1–v5 → MRS keeps exact, inclusive, subdomain and wildcard boundaries', async () => {
  const names = ['+.video.example.org', 'exact.example.net', '.child.example.org', '*.wild.example.com']
  const original = await parseSet('payload:\n' + names.map((k) => '  - "' + k + '"').join('\n'))
  const first = await through(original, 'mrs')
  assert.equal(first.format, 'MRS · domain')
  for (let minor = 8; minor <= 15; minor++) {
    const out = await through(first, 'srs', minor)
    assert.equal(out.format, 'SRS v' + generation(minor))
    assert.deepEqual(await textOf(await through(out, 'mrs')), await textOf(original))
  }
})
test('canonicalize overlapping IPv4 and IPv6 ranges without crossing address families', async () => {
  const set = await parseSet('10.0.0.0/25\n10.0.0.128/25\n10.0.0.42/32\n2001:db8::/32\n::1/128')
  const out = await through(await through(set, 'srs', 8), 'mrs')
  assert.deepEqual(await textOf(out), [
    'IP-CIDR,10.0.0.0/24',
    'IP-CIDR6,2001:db8::/32',
    'IP-CIDR6,::1/128',
  ])
})
test('mixed classical lists require an explicit MRS subset, policies stay separate', async () => {
  const s = await parseSet(
    'DOMAIN,live.test\nDOMAIN-SUFFIX,example.org\nIP-CIDR,10.0.0.0/8,no-resolve\nDST-PORT,100-200'
  )
  assert.equal(s.behavior, 'classical')
  assert.equal(s.hasFlags, true)
  await assert.rejects(exportSet(s, 'mrs'), /纯 IP/)
  assert.equal((await through(s, 'mrs-domain')).count, 2)
  assert.equal((await through(s, 'mrs-ipcidr')).count, 1)
  for (const fmt of ['clash', 'singbox', 'srs', 'text', 'classical'])
    assert.deepEqual(await textOf(await through(s, fmt)), await textOf(s))
})
test('Surge, Loon, QX filters import and export the shared subset', async () => {
  const seed = await parseSet(
    'host, example.net, Video\nhost-suffix,example.org,Video\nip6-cidr,2001:db8::/32,Video\nip-cidr,10.0.0.0/8,Video'
  )
  assert.equal(seed.policy, 'Video')
  for (const fmt of ['surge', 'loon', 'qx'])
    assert.deepEqual(await textOf(await through(seed, fmt)), await textOf(seed))
  assert.match((await exportSet(seed, 'qx', 13, '影音')).data, /host-suffix, example.org, 影音/)
  await assert.rejects(parseSet('host,example.org,DIRECT\nhost,example.net,REJECT'), /多个策略/)
  await assert.rejects(exportSet(await parseSet('PROCESS-NAME,Example'), 'qx'), /不支持/)
})
test('AND, invert and compound restrictions cannot leak through a flattened list', async () => {
  const rows = [
    { type: 'logical', mode: 'and', rules: [{ domain: ['example.org'] }, { port: [443] }] },
    { network: ['tcp'], invert: true },
    { domain_suffix: ['test'], network: ['udp'] },
  ]
  for (const row of rows) {
    const set = await setOf(row)
    assert.equal(set.behavior, 'sing-only')
    await assert.rejects(exportSet(set, 'clash'))
    await assert.rejects(exportSet(set, 'mrs-domain'))
    assert.deepEqual((await through(set, 'srs', 13)).rules, [row])
  }
})
test('SRS version requirements derive from fields, including nested rules', async () => {
  const versions = [1, 1, 2, 3, 3, 4, 5, 5]
  for (let n = 8; n <= 15; n++) {
    assert.equal(generation(n), versions[n - 8])
    assert.equal(minorFor('auto', 'sing-box/1.' + n + '.1'), n)
    assert.equal(minorFor('1.' + n + '.0-beta.6', 'sing-box/1.9.7'), n)
  }
  assert.equal(minorFor(null, 'unidentified'), 13)
  assert.throws(() => minorFor('1.16'))
  assert.throws(() => minorFor('auto', 'sing-box/1.7.2'))
  for (const [n, row] of [
    [10, { process_path_regex: ['^/bin/'] }],
    [11, { network_type: ['wifi'], network_is_expensive: true }],
    [13, { network_interface_address: { wifi: ['192.168.0.0/16'] } }],
    [14, { package_name_regex: ['^org[.]'] }],
  ]) {
    const set = await setOf({ type: 'logical', mode: 'or', rules: [row, { domain: ['test.org'] }] })
    assert.equal(set.minimum, generation(n))
    await assert.rejects(exportSet(set, 'srs', n - 1), /此规则需要/)
    await assert.rejects(exportSet(set, 'singbox', n - 1), /此规则需要/)
    assert.deepEqual((await through(set, 'srs', n)).rules, set.rules)
  }
})
test('sing-box 1.8 source keeps a label boundary and native legacy suffix keeps raw suffix semantics', async () => {
  const s = await setOf({ domain_suffix: ['example.org'] })
  assert.deepEqual((await through(s, 'singbox', 8)).rules, [
    { domain: ['example.org'], domain_suffix: ['.example.org'] },
  ])
  const w = new Writer()
  w.put(Buffer.from([1, 0, 2]))
  writeTrie(w, ['\rexample.org'], false, true)
  w.put(Buffer.from([255, 0]))
  const bytes = Buffer.concat([Buffer.from('SRS\x01'), deflateSync(w.finish())])
  const legacy = await parseSet(bytes)
  assert.deepEqual(legacy.rules, [{ domain_regex: ['example\\.org$'] }])
  assert.equal(legacy.behavior, 'classical')
})
test('reject unknown and damaged binary formats, empty rules and unsafe conversions', async () => {
  const s = await parseSet('+.example.org')
  for (const fmt of ['srs', 'mrs']) {
    const { data } = await exportSet(s, fmt)
    await assert.rejects(parseSet(data.subarray(0, data.length >> 1)))
  }
  for (const bad of [
    'SRS\x06',
    'payload: []',
    '{"version":6,"rules":[]}',
    'IP-CIDR,10.1.0.0/40',
    '<html>service unavailable</html>',
    'DOMAIN,example.org,foo,bar',
  ])
    await assert.rejects(parseSet(bad))
  await assert.rejects(setOf({ not_a_field: ['unknown'] }))
  assert.throws(() =>
    readSRS(Buffer.concat([Buffer.from('SRS\x03'), deflateSync(Buffer.from([1, 0, 79, 255, 0]))]))
  )
  assert.throws(() => writeSRS([{ package_name_regex: ['.*'] }], 1))
})

test('Stash keeps rule provider behavior and applies compact text only to pure sets', async () => {
  for (const input of [
    '+.example.org\n*.1.example.net',
    '192.0.2.0/24\n2001:db8::/32',
    'DOMAIN,example.org\nIP-CIDR,192.0.2.0/24',
  ]) {
    const s = await parseSet(input)
    assert.deepEqual(await textOf(await through(s, 'stash')), await textOf(s))
    if (s.behavior === 'classical') await assert.rejects(exportSet(s, 'stash-text'))
    else assert.equal((await exportSet(s, 'stash-text')).data, input)
  }
})

test('1.8 full route predicates use explicit exact and dotted suffix together', async () => {
  const { singRoute } = await import('../server/sets/providers.js')
  const rule = { domain_suffix: ['example.org'], action: 'reject' }
  assert.deepEqual(singRoute([rule], 8), [
    { domain: ['example.org'], domain_suffix: ['.example.org'], outbound: 'REJECT' },
  ])
  assert.deepEqual(singRoute([rule], 9), [{ domain_suffix: ['example.org'], outbound: 'REJECT' }])
  assert.deepEqual(singRoute([rule], 11), [rule])
})
