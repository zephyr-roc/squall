import { providers, singRoute } from './sets/providers.js'
import { stringify } from 'yaml'
import { z } from 'zod'
import { toSing, hash } from './nodes.js'
import { base64, toURI } from './uri.js'
import { parseRules } from './rules.js'
import { check } from './errors.js'
import { selected } from '../web/selection.js'

export const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^,\x00-\x1f\x7f]+$/)
export const id = z.string().uuid()
export const identity = { id: id.optional(), rev: z.number().int().positive().optional() }
export const profileInput = z.object({
  ...identity,
  name: label,
  rules: z.string().max(400000),
  fallback: label,
  groups: z
    .array(
      z.object({
        name: label,
        mode: z.enum(['select', 'url-test']),
        include: z.string().max(300).default(''),
        exclude: z.string().max(300).default(''),
        picks: z
          .array(
            z.object({
              id,
              keys: z
                .array(z.string().regex(/^[a-f0-9]{24}$/))
                .max(3000)
                .optional(),
            })
          )
          .min(1)
          .max(16),
      })
    )
    .min(1)
    .max(24),
})
export const refs = (p) =>
  Array.from(new Set([...p.groups.flatMap((g) => g.picks.map((k) => k.id)), ...(p.setIds || [])]))
const testUrl = 'https://www.gstatic.com/generate_204'
const reserved = [
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'GLOBAL',
  'COMPATIBLE',
  'MATCH',
  'PROXY-RESERVED',
]

export function compose(p, sources, format, context = {}) {
  const { minor = 13 } = context
  const remote = providers(p, sources, format, context)
  const names = p.groups.map((g) => g.name)
  const used = new Set(reserved)
  for (const name of names) {
    check(!used.has(name.toUpperCase()), '策略组重名或使用了保留名称 · ' + name)
    used.add(name.toUpperCase())
  }
  const rules = parseRules(p.rules, names, p.fallback)
  const unique = new Map(),
    warnings = new Set()
  if (format === 'clash' || format === 'singbox') {
    for (const entry of sources.filter((s) => s.kind === 'ruleset')) {
      if (entry.stale) warnings.add(entry.name + ' 同步失败，请检查规则集的最近成功时间')
      if (entry.hasFlags || entry.policy)
        warnings.add(entry.name + ' 只引用匹配条件，原策略和 no-resolve 不随规则集生效')
    }
  }
  const groups = p.groups.map((g) => {
    const members = new Set()
    check(new Set(g.picks.map((k) => k.id)).size === g.picks.length, '同一策略组不能重复选择来源')
    for (const pick of g.picks) {
      const src = sources.find((s) => s.id === pick.id)
      check(src, '订阅源已删除，请重新选择')
      if (src.skipped.length) warnings.add(src.name + ' 跳过 ' + src.skipped.length + ' 项')
      if (src.stale) warnings.add(src.name + ' 更新失败，正在使用缓存')
      const available = new Set(src.nodes.map((n) => n.key))
      if (pick.keys?.some((k) => !available.has(k))) warnings.add(g.name + ' 有手选节点已从上游移除')
    }
    for (const {
      node: { value },
    } of selected(g, sources)) {
      const { name, ...params } = value
      const fp = hash(JSON.stringify(params))
      if (!unique.has(fp)) {
        let alias = name,
          i = 1
        while (used.has(alias.toUpperCase())) alias = name + ' · ' + ++i
        used.add(alias.toUpperCase())
        unique.set(fp, { name: alias, ...params })
        if (value['skip-cert-verify']) warnings.add('部分节点关闭了证书校验，请确认来源可信')
      }
      members.add(unique.get(fp).name)
    }
    check(members.size, '「' + g.name + '」没有匹配节点，请检查选择与关键词')
    return { name: g.name, mode: g.mode, members: [...members] }
  })
  const nodes = Array.from(unique.values())
  check(
    nodes.length <= 4000 && groups.reduce((sum, g) => sum + g.members.length, 0) <= 16000,
    '方案包含过多节点'
  )
  let output,
    mime = 'text/plain; charset=utf-8',
    ext = 'txt'
  if (format === 'clash' || format === 'provider') {
    const doc =
      format === 'provider'
        ? { proxies: nodes }
        : {
            'mixed-port': 7890,
            'allow-lan': false,
            mode: 'rule',
            'log-level': 'info',
            proxies: nodes,
            'proxy-groups': groups.map((g) => ({
              name: g.name,
              type: g.mode,
              proxies: g.members,
              ...(g.mode === 'url-test' ? { url: testUrl, interval: 300, tolerance: 50 } : {}),
            })),
            ...remote.providers,
            rules: rules.clash,
          }
    output = stringify(doc, { lineWidth: 0 })
    mime = 'text/yaml; charset=utf-8'
    ext = 'yaml'
  } else if (format === 'singbox') {
    output = JSON.stringify(
      {
        log: { level: 'info' },
        ...remote.clients,
        dns: {
          servers: [
            minor >= 12 ? { type: 'local', tag: 'local-dns' } : { tag: 'local-dns', address: 'local' },
          ],
        },
        inbounds: [{ type: 'mixed', listen: '127.0.0.1', listen_port: 7890 }],
        outbounds: [
          ...groups.map((g) => ({
            tag: g.name,
            type: g.mode === 'select' ? 'selector' : 'urltest',
            outbounds: g.members,
            ...(g.mode === 'url-test' ? { url: testUrl, interval: '5m', tolerance: 50 } : {}),
          })),
          ...nodes.map(toSing),
          { type: 'direct', tag: 'DIRECT' },
          ...(minor < 11 && rules.sing.some((r) => r.action === 'reject')
            ? [{ type: 'block', tag: 'REJECT' }]
            : []),
        ],
        route: {
          ...remote.sets,
          ...(minor >= 12 ? { default_domain_resolver: 'local-dns' } : {}),
          rules: singRoute(rules.sing, minor),
          final: p.fallback,
        },
      },
      null,
      2
    )
    mime = 'application/json; charset=utf-8'
    ext = 'json'
  } else {
    check(['uri', 'base64'].includes(format), '未知订阅格式')
    output = nodes.map(toURI).join('\n')
    if (format === 'base64') output = base64(output)
  }
  if (['uri', 'provider', 'base64'].includes(format))
    warnings.add('此格式仅包含节点，不携带策略组与分流规则')
  check(Buffer.byteLength(output) <= 4 * 1024 * 1024, '导出超过 4 MiB，请减少节点或规则')
  return { output, mime, ext, count: nodes.length, warnings: [...warnings] }
}
