import { check } from '../errors.js'
import { generation, legacySource } from './srs.js'

export function setNames(text) {
  return [
    ...new Set(
      text
        .split('\n')
        .map((line) => line.split(',', 2).map((s) => s.trim()))
        .filter(([type]) => type.toUpperCase() === 'RULE-SET')
        .map(([, name]) => name)
    ),
  ]
}

export function providers(profile, sources, format, { origin, minor = 13 } = {}) {
  const names = ['clash', 'singbox'].includes(format) ? setNames(profile.rules) : []
  const clash = [],
    sing = []
  for (const name of names) {
    const set = sources.find((s) => s.kind === 'ruleset' && s.name === name)
    check(set?.enabled && set.token, '规则集不存在或已暂停 · ' + name)
    check(origin, '生成托管规则集需要站点地址')
    const url = origin + '/rules/' + set.token + '?format='
    if (format === 'clash') {
      check(set.behavior !== 'sing-only', '规则集「' + name + '」只能用于 sing-box · ' + set.reason)
      const binary = set.behavior !== 'classical'
      const ext = binary ? 'mrs' : 'yaml'
      clash.push([
        name,
        {
          type: 'http',
          behavior: set.behavior,
          format: ext,
          interval: set.ttl * 60,
          url: url + (binary ? 'mrs' : 'classical'),
          path: './ruleset/squall-' + set.id + '.' + ext,
        },
      ])
    }
    if (format === 'singbox') {
      check(
        generation(minor) >= set.minimum,
        '规则集「' + name + '」需要 SRS v' + set.minimum + '，请提高 sing-box 版本'
      )
      sing.push({
        type: 'remote',
        format: 'binary',
        tag: name,
        url: url + 'srs&sb=1.' + minor,
        update_interval: set.ttl + 'm',
        ...(minor >= 14 ? { http_client: 'squall-http' } : { download_detour: 'DIRECT' }),
      })
    }
  }
  return {
    providers: clash.length ? { 'rule-providers': Object.fromEntries(clash) } : {},
    sets: sing.length ? { rule_set: sing } : {},
    clients:
      sing.length && minor >= 14 ? { http_clients: [{ tag: 'squall-http', detour: 'DIRECT' }] } : {},
  }
}

export function singRoute(rules, minor) {
  if (minor >= 11) return rules
  const source = minor === 8 ? legacySource(rules) : rules
  return source.map(({ action, ...rule }) =>
    action === 'reject' ? { ...rule, outbound: 'REJECT' } : rule
  )
}
