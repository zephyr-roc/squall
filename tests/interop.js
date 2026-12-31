import { inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compose } from '../server/compose.js'
import { exportSet, parseSet } from '../server/sets/convert.js'
import { generation, minorFor } from '../server/sets/srs.js'
import { profile, extra, sample } from './sample.js'

const [dir, version] = process.argv.slice(2)
const path = (f) => join(dir, f)
const run = (cmd, ...args) => execFileSync(path(cmd), args, { stdio: 'inherit', cwd: dir })
const minor = version ? minorFor(version) : 13
const rows = {
  domain: [
    '+.example.org',
    'exact.test',
    '.children.example.net',
    '+.xn--fsqu00a.test',
    '*.wild.example.org',
  ],
  ipcidr: ['10.10.0.0/16', '198.51.100.8/32', '2001:db8::/32', 'fc00::/7'],
}
const sets = []
for (const [kind, items] of Object.entries(rows)) {
  const set = await parseSet(items.join('\n'))
  sets.push({
    ...set,
    kind: 'ruleset',
    id: 'squall-' + kind,
    token: kind.repeat(8),
    name: kind,
    enabled: true,
    ttl: 360,
  })
  const plain = path(kind + '.txt'),
    binary = path(kind + '.mrs'),
    dump = path(kind + '-dump.txt')
  writeFileSync(plain, items.join('\n') + '\n')
  if (!version) {
    writeFileSync(binary, (await exportSet(set, 'mrs')).data)
    run('mihomo', 'convert-ruleset', kind, 'mrs', binary, dump)
    const unpacked = readFileSync(dump, 'utf8').trim().split(/\r?\n/)
    assert.deepEqual(unpacked.sort(), [...items].sort())
    run('mihomo', 'convert-ruleset', kind, 'text', plain, path('native.mrs'))
    const read = await parseSet(readFileSync(path('native.mrs')))
    assert.equal(read.behavior, kind)
    assert.equal(read.count, items.length)
    console.log('Mihomo MRS read/write OK', kind)
  }
}
const p = { ...profile, rules: 'RULE-SET,domain,流媒体\nRULE-SET,ipcidr,DIRECT\n' + profile.rules }
const format = version ? 'singbox' : 'clash'
const { output } = compose(p, [sample, extra, ...sets], format, {
  minor,
  origin: 'https://squall.example.org',
})
if (!version) {
  writeFileSync(path('providers.yaml'), output)
  run('mihomo', '-t', '-d', dir, '-f', path('providers.yaml'))
} else {
  writeFileSync(path('remote.json'), output)
  run('sing-box', 'check', '-c', path('remote.json'))
  const config = JSON.parse(output)
  config.route.rule_set = []
  for (const set of sets) {
    const src = path(set.name + '.json'),
      file = path(set.name + '.srs')
    const binary = await exportSet(set, 'srs', minor)
    assert.equal(binary.data[3], generation(minor))
    writeFileSync(file, binary.data)
    writeFileSync(src, (await exportSet(set, 'singbox', minor)).data)
    run('sing-box', 'rule-set', 'compile', '--output', path('native.srs'), src)
    const native = await parseSet(readFileSync(path('native.srs')))
    assert.equal(native.count, set.count)
    if (minor === 8) {
      // No rule-set match subcommand in 1.8. Compare the entire uncompressed payload.
      assert.deepEqual(
        inflateSync(binary.data.subarray(4)),
        inflateSync(readFileSync(path('native.srs')).subarray(4))
      )
    }
    const canonical = async (r) => (await exportSet(r, 'text')).data.split('\n').sort()
    assert.deepEqual(await canonical(native), await canonical(set))
    config.route.rule_set.push({ type: 'local', format: 'binary', tag: set.name, path: file })
    if (minor >= 11) {
      run('sing-box', 'rule-set', 'decompile', '--output', path('decompiled.json'), file)
      assert.deepEqual(
        await canonical(await parseSet(readFileSync(path('decompiled.json')))),
        await canonical(set)
      )
    }
  }
  writeFileSync(path('local.json'), JSON.stringify(config))
  run('sing-box', 'check', '-c', path('local.json'))
  console.log('Verified sing-box ' + version + ', SRS v' + generation(minor))
}

// Validate the semantic boundary as well as the ability to load a file.
if (version && minor >= 9) {
  for (const [name, expected] of [
    ['example.org', true],
    ['video.example.org', true],
    ['badexample.org', false],
    ['exact.test', true],
    ['www.exact.test', false],
    ['children.example.net', false],
    ['a.children.example.net', true],
  ]) {
    const { status, stderr, stdout } = spawnSync(
      path('sing-box'),
      ['rule-set', 'match', '--format', 'binary', path('domain.srs'), name],
      { cwd: dir, encoding: 'utf8' }
    )
    assert.equal(status, 0, stderr)
    assert.equal(/match rules\.\[/.test(stderr + stdout), expected, name)
  }
}

if (version) {
  const rules = [
    {
      type: 'logical',
      mode: 'and',
      rules: [
        { network: ['tcp'], port: [443, 8443] },
        { domain_keyword: ['ads'], invert: true },
      ],
    },
    { source_ip_cidr: ['10.0.0.0/8'], source_port_range: ['5000:6000'] },
    { query_type: ['A', 'AAAA'] },
    { package_name: ['org.example.demo'] },
  ]
  if (minor >= 10) rules.push({ process_path_regex: ['^/opt/example/'] })
  if (minor >= 11)
    rules.push({
      network_type: ['wifi', 'cellular'],
      network_is_expensive: true,
      network_is_constrained: true,
    })
  if (minor >= 13)
    rules.push({
      network_interface_address: { wifi: ['10.20.0.0/16'] },
      default_interface_address: ['2001:db8::/32'],
    })
  if (minor >= 14) rules.push({ package_name_regex: ['^org[.]example[.]'] })
  const set = await parseSet(JSON.stringify({ version: generation(minor), rules }))
  const source = path('advanced.json'),
    binary = path('advanced.srs')
  writeFileSync(source, (await exportSet(set, 'singbox', minor)).data)
  run('sing-box', 'rule-set', 'compile', '--output', path('native.srs'), source)
  const ref = await parseSet(readFileSync(path('native.srs')))
  const generated = (await exportSet(set, 'srs', minor)).data
  writeFileSync(binary, generated)
  assert.deepEqual((await parseSet(generated)).rules, ref.rules)
  if (minor >= 11) {
    run('sing-box', 'rule-set', 'decompile', '--output', path('decoded.json'), binary)
    run('sing-box', 'rule-set', 'compile', '--output', path('decoded.srs'), path('decoded.json'))
    assert.deepEqual((await parseSet(readFileSync(path('decoded.srs')))).rules, ref.rules)
  }
  console.log('Verified version-specific fields', version)
}
