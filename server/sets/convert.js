import { domainToASCII } from 'node:url'
import { isIP } from 'node:net'
import { parse } from 'yaml'
import { check, Problem } from '../errors.js'
import { address, MAX_ITEMS, MAX_BYTES } from './binary.js'
import { readMRS, writeMRS } from './mrs.js'
import { generation, inspect, legacySource, list, readSRS, writeSRS } from './srs.js'

const names = new Map(
  Object.entries({
    DOMAIN: 'domain',
    'DOMAIN-SUFFIX': 'domain_suffix',
    'DOMAIN-KEYWORD': 'domain_keyword',
    'DOMAIN-REGEX': 'domain_regex',
    'IP-CIDR': 'ip_cidr',
    'IP-CIDR6': 'ip_cidr',
    'SRC-IP-CIDR': 'source_ip_cidr',
    'DST-PORT': 'port',
    'SRC-PORT': 'source_port',
    'PROCESS-NAME': 'process_name',
    'PROCESS-PATH': 'process_path',
    'PROCESS-PATH-REGEX': 'process_path_regex',
    NETWORK: 'network',
  })
)
const aliases = new Map(
  Object.entries({
    HOST: 'DOMAIN',
    'HOST-SUFFIX': 'DOMAIN-SUFFIX',
    'HOST-KEYWORD': 'DOMAIN-KEYWORD',
    'IP6-CIDR': 'IP-CIDR6',
    'DEST-PORT': 'DST-PORT',
  })
)
const operations = new Map([...names].map(([k, v]) => [v, k]))
const qx = new Map(
  Object.entries({
    DOMAIN: 'host',
    'DOMAIN-SUFFIX': 'host-suffix',
    'DOMAIN-KEYWORD': 'host-keyword',
    'IP-CIDR': 'ip-cidr',
    'IP-CIDR6': 'ip6-cidr',
  })
)
const basic = new Set([...qx.keys(), 'DST-PORT', 'SRC-PORT'])
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function domain(value) {
  check(!/[\s,:*?#@\\\/%|!^$]/.test(value) && !value.startsWith('.'), '域名或通配符无效')
  const name = domainToASCII(value)
  check(name && !name.includes('..') && name.length <= 253 && !/[<>"']/.test(name), '域名无效')
  return name
}
function textRules(rows, behavior) {
  const buckets = new Map()
  let policy,
    hasFlags = false
  function add(k, v) {
    if (!buckets.has(k)) buckets.set(k, new Set())
    buckets.get(k).add(v)
  }
  for (const [idx, raw] of rows.entries()) {
    check(typeof raw === 'string', '仅支持字符串规则列表')
    const line = raw.trim().replace(/\s+#.*$/, '')
    if (!line || /^(#|;|\/\/)/.test(line)) continue
    try {
      let [op, v, to, flag, ...rest] = line.split(',').map((x) => x.trim())
      if (v === undefined) {
        v = op
        if (behavior === 'ipcidr' || isIP(v.split('/')[0])) op = v.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'
        else if (v.includes('*')) {
          check(!v.startsWith('+.') && !v.startsWith('.'), '不支持多层混合通配符')
          const labels = v
            .split('.')
            .map((s) => (s === '*' ? '[^.]+' : esc(domain(s + '.invalid').slice(0, -8))))
          add('domain_regex', '^' + labels.join('\\.') + '$')
          continue
        } else if (v.startsWith('+.')) {
          v = v.slice(2)
          op = 'DOMAIN-SUFFIX'
        } else if (v.startsWith('.')) {
          add('domain_suffix', '.' + domain(v.slice(1)))
          continue
        } else op = 'DOMAIN'
      }
      op = aliases.get(op.toUpperCase()) || op.toUpperCase()
      let k = names.get(op)
      check(k && v && !rest.length, '不支持的规则类型或参数')
      check(!flag || flag === 'no-resolve', '不支持的附加选项')
      check(!op.endsWith('REGEX') || !to, '正则中含逗号或额外策略，无法安全解析')
      if (to === 'no-resolve') {
        flag = to
        to = undefined
      }
      if (flag) hasFlags = true
      if (to) {
        check(!policy || policy === to, '包含多个策略，请按策略分开导入')
        policy = to
      }
      if (k === 'domain' || k === 'domain_suffix') v = domain(v)
      if (k.endsWith('ip_cidr')) {
        const { width } = address(v)
        check(op === 'SRC-IP-CIDR' || (width === 32) === (op === 'IP-CIDR'), 'IP 地址族不符')
        if (!v.includes('/')) v += '/' + width
      }
      if (k === 'network') v = v.toLowerCase()
      if (k.endsWith('port')) {
        check(/^\d{1,5}(-\d{1,5})?$/.test(v), '端口或范围无效')
        if (v.includes('-')) {
          k += '_range'
          v = v.replace('-', ':')
        } else v = Number(v)
      }
      add(k, v)
    } catch (e) {
      throw new Problem(
        '规则第 ' + (idx + 1) + ' 行 · ' + (e instanceof Problem ? e.message : '格式错误')
      )
    }
  }
  const rules = Array.from(buckets, ([k, values]) => ({ [k]: [...values] }))
  return { rules, policy, hasFlags }
}
function convertibles(rules) {
  const pairs = [],
    domains = [],
    ips = []
  function walk(row) {
    check(!row.invert, '反选条件无法直接转成列表')
    if (row.type === 'logical') {
      check(row.mode === 'or', 'AND 不能拆为多条独立规则')
      row.rules.forEach(walk)
      return
    }
    const keys = Object.keys(row).filter((k) => k !== 'type' && k !== 'invert')
    check(
      keys.length === 1 ||
        keys.every((k) =>
          ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'ip_cidr'].includes(k)
        ),
      '多条件规则不可直接拆分，会改变匹配范围'
    )
    for (const k of keys) {
      for (let value of list(row[k])) {
        let op = operations.get(k)
        if (k === 'domain') {
          domains.push(domain(value))
        } else if (k === 'domain_suffix') {
          if (value.startsWith('.')) {
            domains.push('.' + domain(value.slice(1)))
            op = 'DOMAIN-REGEX'
            value = '^.+\\.' + esc(value.slice(1)) + '$'
          } else domains.push('+.' + domain(value))
        } else if (k === 'domain_regex' && value.startsWith('^') && value.endsWith('$')) {
          const parts = value.slice(1, -1).split('\\.')
          if (parts.includes('[^.]+') && parts.every((p) => p === '[^.]+' || /^[a-z0-9_-]+$/i.test(p))) {
            domains.push(parts.map((p) => (p === '[^.]+' ? '*' : p)).join('.'))
          }
        } else if (k === 'ip_cidr' || k === 'source_ip_cidr') {
          const { width } = address(value)
          if (!value.includes('/')) value += '/' + width
          if (k === 'ip_cidr') {
            op = width === 32 ? 'IP-CIDR' : 'IP-CIDR6'
            ips.push(value)
          }
        } else if (k === 'port_range' || k === 'source_port_range') {
          op = k === 'port_range' ? 'DST-PORT' : 'SRC-PORT'
          const [a, b] = value.split(':')
          value = (a || '0') + '-' + (b || '65535')
        } else if (k === 'network') {
          check(value !== 'icmp', 'ICMP 暂不支持此输出')
          value = value.toUpperCase()
        } else if (k === 'adguard_domain') {
          check(/^\|\|?[\w.-]+\^$/.test(value), 'AdGuard 通配符无法等价转换')
          op = value.startsWith('||') ? 'DOMAIN-SUFFIX' : 'DOMAIN'
          value = domain(value.replace(/^\|+/, '').slice(0, -1))
          domains.push(op === 'DOMAIN' ? value : '+.' + value)
        }
        check(op && !/[,\r\n]/.test(value), '不兼容的规则字段或含逗号的条件 · ' + k)
        pairs.push([op, value])
      }
    }
  }
  rules.forEach(walk)
  const behavior =
    domains.length === pairs.length ? 'domain' : ips.length === pairs.length ? 'ipcidr' : 'classical'
  return { pairs, domains, ips, behavior }
}

export async function parseSet(data) {
  const input = Buffer.from(data)
  check(input.length && input.length <= 4 * 1024 * 1024, '规则集为空或超过 4 MiB')
  try {
    let parsed, format
    if (input.subarray(0, 3).toString() === 'SRS') {
      parsed = readSRS(input)
      format = 'SRS v' + parsed.version
    } else if (input.length >= 4 && input.readUInt32LE() === 0xfd2fb528) {
      const { rows, behavior } = await readMRS(input)
      parsed = textRules(rows, behavior)
      format = 'MRS · ' + behavior
    } else {
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(input).trim()
      if (raw.startsWith('{')) {
        const doc = JSON.parse(raw)
        if (doc.payload) {
          parsed = textRules(doc.payload)
          format = 'Clash'
        } else {
          check(
            Number.isInteger(doc.version) &&
              doc.version >= 1 &&
              doc.version <= 5 &&
              Array.isArray(doc.rules),
            '请输入 sing-box v1–v5 源规则集 JSON'
          )
          parsed = { rules: doc.rules, version: doc.version }
          format = 'sing-box v' + doc.version
        }
      } else {
        let rows = raw.split(/\r?\n/)
        format = 'Text'
        if (/^payload\s*:/m.test(raw) || /^-\s+/m.test(raw)) {
          const doc = parse(raw, { maxAliasCount: 0, logLevel: 'error' })
          rows = doc?.payload || doc
          format = 'Clash'
        }
        check(Array.isArray(rows) && rows.length <= MAX_ITEMS, '规则列表无效或过大')
        parsed = textRules(rows)
      }
    }
    const { rules, policy, hasFlags } = parsed
    const meta = inspect(rules)
    check(
      meta.count <= MAX_ITEMS && Buffer.byteLength(JSON.stringify(rules)) <= MAX_BYTES / 2,
      '规则集展开后过大'
    )
    let behavior,
      domainCount = 0,
      ipCount = 0,
      reason
    try {
      const table = convertibles(rules)
      behavior = table.behavior
      domainCount = table.domains.length
      ipCount = table.ips.length
    } catch (e) {
      if (!(e instanceof Problem)) throw e
      behavior = 'sing-only'
      reason = e.message
    }
    return { ...meta, format, behavior, domainCount, ipCount, reason, rules, policy, hasFlags }
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem('无法读取规则集，请检查编码、二进制版本及文件完整性')
  }
}

export async function exportSet(set, format, minor = 13, policy) {
  const version = generation(minor)
  const { rules } = set
  let data,
    ext = 'list',
    mime = 'text/plain; charset=utf-8'
  if (format === 'srs' || format === 'singbox') {
    check(version >= set.minimum, '此规则需要 v' + set.minimum + ' 或更高格式，请提高 sing-box 目标版本')
    if (format === 'srs') {
      data = writeSRS(rules, version)
      ext = 'srs'
    } else {
      check(!set.adguard, 'AdGuard 内部匹配器请导出 SRS')
      data = JSON.stringify({ version, rules: minor === 8 ? legacySource(rules) : rules })
      ext = 'json'
      mime = 'application/json'
    }
  } else {
    const { pairs, domains, ips, behavior } = convertibles(rules)
    if (format === 'mrs' || format === 'mrs-domain' || format === 'mrs-ipcidr') {
      const kind = format === 'mrs' ? behavior : format.slice(4)
      data = await writeMRS(kind === 'domain' ? domains : ips, kind)
      ext = 'mrs'
    } else {
      const classic = pairs.map((p) => p.join(','))
      if (format === 'stash-text') {
        check(
          behavior === 'domain' || behavior === 'ipcidr',
          'Stash 精简文本仅适用于纯域名或纯 IP 规则集'
        )
        data = (behavior === 'domain' ? domains : ips).join('\n')
        ext = 'txt'
      } else if (format === 'clash' || format === 'classical' || format === 'stash') {
        if (format === 'stash' && behavior === 'classical') {
          for (const [op] of pairs) check(basic.has(op), 'Stash 混合规则暂不支持此条件 · ' + op)
        }
        const rows =
          format === 'classical'
            ? classic
            : behavior === 'domain'
              ? domains
              : behavior === 'ipcidr'
                ? ips
                : classic
        data = 'payload:\n' + rows.map((x) => '  - ' + JSON.stringify(x)).join('\n') + '\n'
        ext = 'yaml'
        mime = 'text/yaml; charset=utf-8'
      } else if (format === 'qx') {
        const to = policy || set.policy || 'proxy'
        check(/^[^,\x00-\x1f#;]{1,64}$/.test(to), 'Quantumult X 策略名无效')
        data = pairs
          .map(([op, v]) => {
            check(qx.has(op), 'Quantumult X 不支持等价转换 · ' + op)
            return [qx.get(op), v, to].join(', ')
          })
          .join('\n')
      } else if (format === 'surge' || format === 'loon') {
        data = pairs
          .map(([op, v]) => {
            check(basic.has(op) && !String(v).includes('\n'), '无法等价转换到 ' + format + ' · ' + op)
            return (op === 'DST-PORT' ? 'DEST-PORT' : op) + ',' + v
          })
          .join('\n')
      } else {
        check(format === 'text', '未知的规则集格式')
        data = classic.join('\n')
      }
    }
  }
  if (Buffer.isBuffer(data)) mime = 'application/octet-stream'
  check(Buffer.byteLength(data) <= 8 * 1024 * 1024, '导出超过 8 MiB')
  return { data, mime, ext }
}
