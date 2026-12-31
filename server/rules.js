import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import { check, Problem } from './errors.js'
import { MAX_SOURCE, readConfig } from './nodes.js'

const mapping = new Map([
  ['DOMAIN', 'domain'],
  ['DOMAIN-SUFFIX', 'domain_suffix'],
  ['DOMAIN-KEYWORD', 'domain_keyword'],
  ['IP-CIDR', 'ip_cidr'],
  ['IP-CIDR6', 'ip_cidr'],
  ['DST-PORT', 'port'],
  ['SRC-PORT', 'source_port'],
  ['PROCESS-NAME', 'process_name'],
  ['NETWORK', 'network'],
])

export function parseRules(text, groups, fallback) {
  const targets = new Set([...groups, 'DIRECT', 'REJECT'])
  check(targets.has(fallback) && fallback !== 'REJECT', '请选择有效的默认策略组或 DIRECT')
  const clash = [],
    sing = []
  for (const [i, raw] of text.split('\n').entries()) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const [op, arg, to, option, ...tail] = raw.split(',').map((s) => s.trim())
    const fail = (msg) => {
      throw new Problem('规则第 ' + (i + 1) + ' 行 · ' + msg)
    }
    const type = op.toUpperCase()
    const key = type === 'RULE-SET' ? 'rule_set' : mapping.get(type)
    if (!key) fail(type === 'MATCH' ? '请用默认策略设置兜底' : '暂不支持此规则类型')
    if (
      !arg ||
      /[\x00-\x1f]/.test(arg) ||
      tail.length ||
      (option && (option !== 'no-resolve' || key !== 'ip_cidr'))
    )
      fail('参数错误')
    if (!targets.has(to)) fail('目标策略组不存在，请检查名称')
    let val = arg
    if (key === 'ip_cidr') {
      const [ip, bits, ...other] = val.split('/')
      const v = type === 'IP-CIDR6' ? 6 : 4
      if (
        other.length ||
        isIP(ip) !== v ||
        !/^\d{1,3}$/.test(bits) ||
        Number(bits) > (v === 6 ? 128 : 32)
      )
        fail('CIDR 无效')
    } else if (key.endsWith('port')) {
      if (!/^\d{1,5}$/.test(val) || +val < 1 || +val > 65535) fail('请填写 1–65535 的端口')
      val = Number(val)
    } else if (key === 'network') {
      val = val.toLowerCase()
      if (!['tcp', 'udp'].includes(val)) fail('仅支持 TCP / UDP')
    } else if (key === 'domain' || key === 'domain_suffix') {
      if (/[\s\/:*?#@\\]/.test(val)) fail('请输入域名')
      val = domainToASCII(val.replace(/^\./, ''))
      if (!val) fail('域名无效')
    }
    clash.push([type, key === 'network' ? val.toUpperCase() : val, to, option].filter(Boolean).join(','))
    const action = to === 'REJECT' ? { action: 'reject' } : { action: 'route', outbound: to }
    sing.push({ [key]: [val], ...action })
  }
  check(clash.length <= 5000, '每个方案最多 5000 条规则')
  clash.push('MATCH,' + fallback)
  return { clash, sing }
}

// Return conditions only. Never send the remote URL or any of its proxies with a rules preview.
export function sourceRules(raw) {
  const doc = readConfig(raw)
  const rows = doc?.rules || doc?.route?.rules
  check(Array.isArray(rows) && rows.length <= 5000, '这个来源没有内联分流规则，或超过 5000 条')
  const groups = new Map()
  let skipped = 0,
    size = 0,
    count = 0
  for (const row of rows) {
    const label =
      typeof row === 'string'
        ? row.split(',')[2]?.trim()
        : row?.action === 'reject'
          ? 'REJECT'
          : row?.outbound
    if (typeof label !== 'string' || !label || label.length > 180 || /[,\r\n]/.test(label)) {
      skipped++
      continue
    }
    const lines = groups.get(label) || []
    let result
    try {
      result = convert([row], label)
    } catch {
      skipped++
      continue
    }
    size += Buffer.byteLength(result.text)
    count += result.text.split('\n').length
    check(count <= 5000 && size <= MAX_SOURCE, '展开后规则过多')
    lines.push(result.text)
    groups.set(label, lines)
  }
  check(groups.size, '这个来源没有可导入的兼容规则')
  return { groups: Array.from(groups, ([name, lines]) => ({ name, text: lines.join('\n') })), skipped }
}

export function importRules(raw, target) {
  check(
    typeof raw === 'string' && raw.trim() && Buffer.byteLength(raw) <= MAX_SOURCE,
    '规则为空或超过 2 MiB'
  )
  const doc =
    /^\s*(?:rules:|payload:|\{|\[|- )/m.test(raw) || /^route:/m.test(raw) ? readConfig(raw) : null
  const rows = doc?.rules || doc?.payload || doc?.route?.rules || doc || raw.split('\n')
  check(
    Array.isArray(rows) && rows.length <= 5000,
    '请导入规则列表、Clash rules / payload 或 sing-box route.rules'
  )
  return convert(rows, target)
}

// Only flatten single-condition route rules. Splitting an AND expression would broaden its scope.
function convert(rows, target) {
  const lines = []
  let skipped = 0
  for (const row of rows) {
    if (typeof row === 'string') {
      let s = row.trim()
      if (!s || s.startsWith('#')) continue
      if (!s.includes(',')) {
        if (s.includes('/')) s = (s.includes(':') ? 'IP-CIDR6,' : 'IP-CIDR,') + s
        else s = 'DOMAIN-SUFFIX,' + s.replace(/^[+.]+\s*/, '')
      }
      const [type, v, , option] = s.split(',').map((x) => x.trim())
      if (!mapping.has(type.toUpperCase()) || !v) {
        skipped++
        continue
      }
      lines.push(
        [type.toUpperCase(), v, target, option === 'no-resolve' ? option : null]
          .filter(Boolean)
          .join(',')
      )
    } else if (row && typeof row === 'object') {
      const fields = Object.keys(row).filter((k) => !['outbound', 'action'].includes(k))
      const k = fields[0]
      const kind = Array.from(mapping).find(([, v]) => v === k)?.[0]
      if (fields.length !== 1 || !kind || (row.action && !['route', 'reject'].includes(row.action))) {
        skipped++
        continue
      }
      for (const v of [row[k]].flat()) {
        check(['number', 'string'].includes(typeof v) && !/[,\r\n]/.test(v), '无法导入复合条件')
        lines.push([k === 'ip_cidr' && String(v).includes(':') ? 'IP-CIDR6' : kind, v, target].join(','))
      }
    } else skipped++
    check(lines.length <= 5000, '规则数量超出上限')
  }
  check(lines.length, '没有可导入的兼容规则')
  const text = lines.join('\n')
  parseRules(text, [target], 'DIRECT')
  return { text, skipped }
}
