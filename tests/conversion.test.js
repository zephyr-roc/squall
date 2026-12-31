import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { parseNodes } from '../server/nodes.js'
import { compose } from '../server/compose.js'
import { parseRules, importRules } from '../server/rules.js'
import { toURI, base64 } from '../server/uri.js'
import { publicIP, safeURL } from '../server/upstream.js'
import { sample, extra, uris, profile } from './sample.js'

test('node URIs, base64, Unicode, TLS and duplicate names', () => {
  assert.deepEqual(sample.skipped, [])
  assert.equal(sample.nodes.length, uris.length)
  assert.notEqual(sample.nodes[0].key, sample.nodes[4].key)
  for (const item of sample.nodes) {
    const uri = toURI(item.value)
    const round = parseNodes(base64(uri))
    assert.deepEqual(round.nodes[0].value, item.value)
  }
  assert.equal(sample.nodes[1].value.password, 'a@b#c')
  assert.equal(sample.nodes[6].value['reality-opts']['short-id'], '01234567')
})
test('legacy Shadowsocks, URI escaping, IPv6', () => {
  const raw = 'ss://' + base64('aes-256-gcm:pass:@word@[2001:db8::10]:8443') + '#test'
  const n = parseNodes(raw).nodes[0].value
  assert.equal(n.password, 'pass:@word')
  assert.equal(n.server, '2001:db8::10')
  assert.deepEqual(parseNodes(toURI(n)).nodes[0].value, n)
})
test('Clash and sing-box preserve the portable node fields; never forward upstream settings', () => {
  for (const format of ['clash', 'singbox']) {
    const { output, count } = compose(profile, [sample, extra], format)
    assert.equal(count, 9)
    const result = parseNodes(output)
    assert.deepEqual(result.skipped, [])
    assert.equal(result.nodes.length, 9)
    const src = [...sample.nodes, ...extra.nodes]
    for (const [i, n] of result.nodes.entries()) {
      const expected = { ...src[i].value }
      if (i === 4) expected.name += ' · 2'
      assert.deepEqual(n.value, expected)
    }
    const doc = parse(output)
    assert.equal(doc.route?.final || doc.rules.at(-1), 'singbox' === format ? '默认' : 'MATCH,默认')
    if (format === 'singbox') {
      assert.equal(doc.route.rules[0].action, 'reject')
      assert.deepEqual(doc.outbounds[1].outbounds, ['Tokyo', '香港', 'Tokyo · 2'])
    } else assert.equal(doc['proxy-groups'][1].type, 'url-test')
  }
  const src = parseNodes(
    'external-controller: 0.0.0.0:9090\nproxies:\n  - {type: trojan, name: a, server: example.org, port: 443, password: b, arbitrary: unsafe}'
  )
  assert.doesNotMatch(JSON.stringify(src), /unsafe|9090/)
})
test('explicit selection excludes credentials of unselected nodes, duplicate entries collapse', () => {
  const p = structuredClone(profile)
  p.groups[0].picks = [{ id: sample.id, keys: [sample.nodes[0].key] }, { id: extra.id }]
  p.groups[0].exclude = 'DC'
  p.groups[1].include = 'Tokyo'
  const { output, count } = compose(p, [sample, extra], 'provider')
  assert.equal(count, 2)
  assert.equal(parse(output).proxies.length, 2)
  assert.doesNotMatch(output, /sg\.example|dc\.example|a@b/)
  for (const f of ['base64', 'uri'])
    assert.equal(parseNodes(compose(p, [sample, extra], f).output).nodes.length, 2)
  assert.throws(() => compose(profile, [sample, extra], 'uri'), /SOCKS5/)
})
test('misconfigured groups fail closed', () => {
  const p = structuredClone(profile)
  p.groups[1].include = 'nonexistent'
  assert.throws(() => compose(p, [sample, extra], 'clash'), /没有匹配/)
  p.groups[1].name = 'DIRECT'
  assert.throws(() => compose(p, [sample, extra], 'clash'), /保留名称/)
})
test('invalid and unsupported input is identified', () => {
  assert.throws(() => parseNodes('<html>not a subscription</html>'))
  assert.throws(() => parseNodes('A'.repeat(2097153)), /2 MiB/)
  const src = parseNodes(uris[0] + '\nfoo://broken\nvmess://malformed')
  assert.equal(src.skipped.length, 2)
  assert.equal(src.nodes.length, 1)
  assert.throws(() => parseNodes('proxies: [{type: trojan, name: 1, port: -1, server: a}]'))
})
test('rule formats reject unknown groups and invalid addresses', () => {
  for (const rule of [
    'IP-CIDR,1.2.3.4/33,DIRECT',
    'DST-PORT,0,DIRECT',
    'DOMAIN,test,不存在',
    'MATCH,DIRECT',
    'NETWORK,icmp,DIRECT',
  ]) {
    assert.throws(() => parseRules(rule, [], 'DIRECT'), /第 1 行/)
  }
  const result = parseRules('DOMAIN-SUFFIX,例子.测试,DIRECT\nNETWORK,tcp,REJECT', [], 'DIRECT')
  assert.match(result.clash[0], /xn--/)
  assert.deepEqual(result.sing[1], { network: ['tcp'], action: 'reject' })
})
test('rule import remaps policies without splitting compound conditions', () => {
  const file = JSON.stringify({
    route: {
      rules: [
        { domain: ['a.com', 'b.com'], outbound: 'old' },
        { domain: 'c.com', port: 80, outbound: 'old' },
        { ip_cidr: ['2001:db8::/32'], action: 'reject' },
      ],
    },
  })
  assert.deepEqual(importRules(file, '新组'), {
    text: 'DOMAIN,a.com,新组\nDOMAIN,b.com,新组\nIP-CIDR6,2001:db8::/32,新组',
    skipped: 1,
  })
  assert.equal(
    importRules('payload:\n  - "+.example.org"\n  - 10.0.0.0/8', 'DIRECT').text,
    'DOMAIN-SUFFIX,example.org,DIRECT\nIP-CIDR,10.0.0.0/8,DIRECT'
  )
  assert.equal(importRules('rules:\n  - DOMAIN,example.org,old\n  - MATCH,old', '新组').skipped, 1)
})
test('only public HTTPS hosts are accepted including on redirects', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '100.100.100.200',
    '169.254.169.254',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::2',
    'fe80::1',
    '64:ff9b::1',
    '198.18.0.1',
  ])
    assert.equal(publicIP(ip), false)
  for (const url of [
    'file:///etc/hosts',
    'https://127.1/',
    'https://user:pass@a.org/',
    'http://example.com/',
    'https://[::1]/',
    'https://0x7f000001/',
  ])
    assert.throws(() => safeURL(url))
  assert.ok(publicIP('2606:4700:4700::1111'))
  assert.ok(publicIP('1.1.1.1'))
  assert.throws(() => safeURL('https://evilexample.org', 'example.org'))
  assert.equal(safeURL('https://example.org', 'example.org').hostname, 'example.org')
})

test('extract per-policy rules from upstream configs without including nodes', async () => {
  const { sourceRules } = await import('../server/rules.js')
  const clash = sourceRules(
    'proxies: [{name: private}]\nrules:\n  - DOMAIN,a.org,HK\n  - MATCH,HK\n  - DOMAIN-SUFFIX,b.org,DIRECT\n  - GEOIP,CN,DIRECT'
  )
  assert.deepEqual(clash, {
    groups: [
      { name: 'HK', text: 'DOMAIN,a.org,HK' },
      { name: 'DIRECT', text: 'DOMAIN-SUFFIX,b.org,DIRECT' },
    ],
    skipped: 2,
  })
  const sing = sourceRules(
    JSON.stringify({
      route: {
        rules: [
          { domain: ['example.net', 'example.com'], outbound: 'us' },
          { action: 'reject', port: [3000] },
        ],
      },
    })
  )
  assert.equal(sing.groups.length, 2)
  assert.equal(
    importRules(sing.groups[0].text, '新组').text,
    'DOMAIN,example.net,新组\nDOMAIN,example.com,新组'
  )
  assert.equal(sing.groups[1].text, 'DST-PORT,3000,REJECT')
})
