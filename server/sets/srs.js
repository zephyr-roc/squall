import { inflateSync, deflateSync } from 'node:zlib'
import { check } from '../errors.js'
import {
  Reader,
  Writer,
  valid,
  readTrie,
  writeTrie,
  readRanges,
  writeRanges,
  address,
  ipString,
  MAX_BYTES,
} from './binary.js'

// Field IDs are part of the SRS wire format and must not be reordered.
const fields = [
  'query_type',
  'network',
  'domain',
  'domain_keyword',
  'domain_regex',
  'source_ip_cidr',
  'ip_cidr',
  'source_port',
  'source_port_range',
  'port',
  'port_range',
  'process_name',
  'process_path',
  'package_name',
  'wifi_ssid',
  'wifi_bssid',
  'adguard_domain',
  'process_path_regex',
  'network_type',
  'network_is_expensive',
  'network_is_constrained',
  'network_interface_address',
  'default_interface_address',
  'package_name_regex',
]
const interfaces = ['wifi', 'cellular', 'ethernet', 'other']
const dns = new Map(
  Object.entries({
    A: 1,
    NS: 2,
    CNAME: 5,
    SOA: 6,
    PTR: 12,
    MX: 15,
    TXT: 16,
    AAAA: 28,
    SRV: 33,
    NAPTR: 35,
    DS: 43,
    RRSIG: 46,
    DNSKEY: 48,
    TLSA: 52,
    SVCB: 64,
    HTTPS: 65,
    ANY: 255,
    CAA: 257,
  })
)

export function generation(minor) {
  return minor < 10 ? 1 : minor < 11 ? 2 : minor < 13 ? 3 : minor < 14 ? 4 : 5
}
export function minorFor(value, ua = '') {
  if (!value || value === 'auto') {
    const match = /sing[-_ ]?box[ /_-]+1\.(\d+)\b/i.exec(ua || '')
    check(!match || +match[1] >= 8, 'sing-box 规则集需要 1.8 或更高版本')
    return match ? Math.min(15, +match[1]) : 13
  }
  const m = /^1\.(8|9|1[0-5])(?:\.\d+(?:-[\w.-]+)?)?$/.exec(value)
  check(m, 'sing-box 版本范围为 1.8–1.15')
  return +m[1]
}
export function list(v) {
  return Array.isArray(v) ? v : [v]
}
function keyId(key) {
  const id = key === 'domain_suffix' ? 2 : fields.indexOf(key)
  check(id >= 0, '未知 sing-box 规则字段 · ' + key)
  return id
}
const since = (id) => (id < 16 ? 1 : id < 18 ? 2 : id < 21 ? 3 : id < 23 ? 4 : 5)
function u16(v, id) {
  const n = id === 0 && dns.has(v) ? dns.get(v) : Number(v)
  valid(Number.isInteger(n) && n >= 0 && n <= 65535)
  return n
}
function iface(v) {
  const i = interfaces.indexOf(v)
  valid(i >= 0)
  return i
}
function validateValues(id, values) {
  check(values.length > 0, '规则字段不能为空')
  for (const v of values) {
    if ([0, 7, 9].includes(id)) {
      u16(v, id)
      continue
    }
    valid(typeof v === 'string' && v.length > 0 && v.length <= 4096 && !/[\x00-\x1f]/.test(v))
    if (id === 18) iface(v)
    if (id === 1) valid(['tcp', 'udp', 'icmp'].includes(v))
    if (id === 2) valid(Buffer.byteLength(v) <= 253 && !/[\s,/*+]/.test(v))
    if ([5, 6, 22].includes(id)) address(v)
    if (id === 8 || id === 10) {
      const range = /^(\d{0,5}):(\d{0,5})$/.exec(v)
      valid(range && +(range[1] || 0) <= +(range[2] || 65535) && +(range[2] || 65535) <= 65535)
    }
  }
}
export function inspect(rules) {
  let minimum = 1,
    count = 0,
    adguard = false
  function walk(rows, depth) {
    valid(depth <= 12 && Array.isArray(rows) && rows.length > 0)
    for (const row of rows) {
      valid(row && typeof row === 'object' && !Array.isArray(row))
      if ('invert' in row) valid(typeof row.invert === 'boolean')
      if (row.type === 'logical') {
        valid(
          ['and', 'or'].includes(row.mode) &&
            Object.keys(row).every((k) => ['type', 'rules', 'mode', 'invert'].includes(k))
        )
        walk(row.rules, depth + 1)
        continue
      }
      valid([undefined, 'default', ''].includes(row.type))
      const before = count
      for (const [k, v] of Object.entries(row)) {
        if (k === 'type' || k === 'invert') continue
        const id = keyId(k)
        minimum = Math.max(minimum, since(id))
        if (id === 16) adguard = true
        if (id === 19 || id === 20) {
          valid(typeof v === 'boolean')
          if (v) count++
          continue
        }
        if (id === 21) {
          valid(v && typeof v === 'object')
          for (const [name, items] of Object.entries(v)) {
            iface(name)
            validateValues(22, list(items))
            count += list(items).length
          }
        } else {
          validateValues(id, list(v))
          if (id === 1 && list(v).includes('icmp')) minimum = Math.max(minimum, 4)
          count += list(v).length
        }
      }
      valid(count > before)
    }
  }
  walk(rules, 0)
  return { minimum, count, adguard }
}
function domains(keys) {
  const legacy = []
  const exact = new Set(),
    suffix = new Set()
  for (const key of keys) {
    if (key.startsWith('\n')) suffix.add(key.slice(1))
    else if (key.startsWith('\r.')) suffix.add(key.slice(1))
    else if (key.startsWith('\r')) {
      // 1.8 matched a literal suffix even without a DNS label boundary.
      valid(key.length > 1)
      legacy.push(key.slice(1).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&') + '$')
    } else exact.add(key)
  }
  for (const name of exact) {
    if (suffix.delete('.' + name)) suffix.add(name)
    if (suffix.has(name)) exact.delete(name)
  }
  return {
    ...(legacy.length ? { domain_regex: legacy } : {}),
    ...(exact.size ? { domain: [...exact] } : {}),
    ...(suffix.size ? { domain_suffix: [...suffix] } : {}),
  }
}
// 1.8 source rules require two entries to express the modern inclusive suffix.
export function legacySource(rows) {
  return rows.map((row) => {
    if (row.type === 'logical') return { ...row, rules: legacySource(row.rules) }
    if (!row.domain_suffix) return row
    const exact = new Set(row.domain ? list(row.domain) : [])
    const suffix = new Set()
    for (const name of list(row.domain_suffix)) {
      if (name.startsWith('.')) suffix.add(name)
      else {
        exact.add(name)
        suffix.add('.' + name)
      }
    }
    return { ...row, ...(exact.size ? { domain: [...exact] } : {}), domain_suffix: [...suffix] }
  })
}
function domainKeys(rule, version) {
  const keys = new Set(rule.domain ? list(rule.domain) : [])
  for (const name of rule.domain_suffix ? list(rule.domain_suffix) : []) {
    if (name.startsWith('.')) keys.add('\r' + name)
    else if (version === 1) {
      keys.add(name)
      keys.add('\r.' + name)
    } else {
      keys.delete(name)
      keys.add('\n' + name)
    }
  }
  return keys
}
const adDecode = (s) =>
  (s.startsWith('\r') ? '' : s.startsWith('\n') ? '||' : '|') +
  s.replace(/^[\r\n]/, '').replace(/\x08$/, '') +
  (s.endsWith('\b') ? '' : '^')
const adEncode = (s) =>
  (s.startsWith('||') ? '\n' : s.startsWith('|') ? '' : '\r') +
  s.replace(/^\|{1,2}/, '').replace(/\^$/, '') +
  (s.endsWith('^') ? '' : '\b')

export function readSRS(input) {
  const version = input[3]
  valid(input.subarray(0, 3).toString() === 'SRS' && version >= 1 && version <= 5)
  const r = new Reader(inflateSync(input.subarray(4), { maxOutputLength: MAX_BYTES }))
  const prefix = () => {
    const n = r.len()
    valid(n === 4 || n === 16)
    return ipString(r.take(n)) + '/' + r.byte()
  }
  function read(depth) {
    valid(depth < 13)
    const row = {}
    if (r.bit()) {
      row.type = 'logical'
      row.mode = r.bit() ? 'or' : 'and'
      row.rules = r.many(() => read(depth + 1))
    } else {
      const seen = new Set()
      for (let id = r.byte(); id !== 255; id = r.byte()) {
        valid(id < fields.length && !seen.has(id))
        seen.add(id)
        const k = fields[id]
        switch (id) {
          case 2:
            {
              const decoded = domains(readTrie(r))
              if (row.domain_regex)
                decoded.domain_regex = [...row.domain_regex, ...(decoded.domain_regex || [])]
              Object.assign(row, decoded)
            }
            break
          case 4:
            row[k] = [...(row[k] || []), ...r.many(() => r.string())]
            break
          case 5:
          case 6:
            row[k] = readRanges(r)
            break
          case 0:
          case 7:
          case 9:
            row[k] = r.many(() => r.take(2).readUInt16BE())
            break
          case 16:
            row[k] = readTrie(r).map(adDecode)
            break
          case 18:
            row[k] = r.many(() => interfaces[r.byte()])
            break
          case 19:
          case 20:
            row[k] = true
            break
          case 21:
            row[k] = Object.fromEntries(r.many(() => [interfaces[r.byte()], r.many(prefix)]))
            break
          case 22:
            row[k] = r.many(prefix)
            break
          default:
            row[k] = r.many(() => r.string())
        }
      }
    }
    if (r.bit()) row.invert = true
    return row
  }
  const rules = r.many(() => read(0))
  r.done()
  return { rules, version }
}

export function writeSRS(rules, version) {
  const { minimum } = inspect(rules)
  check(version >= minimum && version <= 5, '此规则至少需要 SRS v' + minimum)
  const w = new Writer()
  function prefixes(items) {
    w.len(list(items).length)
    for (const ip of list(items)) {
      const { data, prefix } = address(ip)
      w.len(data.length)
      w.put(data)
      w.byte(prefix)
    }
  }
  function write(rows) {
    w.len(rows.length)
    for (const row of rows) {
      if (row.type === 'logical') {
        w.byte(1)
        w.byte(row.mode === 'or' ? 1 : 0)
        write(row.rules)
      } else {
        w.byte(0)
        for (const [id, key] of fields.entries()) {
          const value = row[key]
          if (id === 2 && (value || row.domain_suffix)) {
            w.byte(2)
            writeTrie(w, domainKeys(row, version), false, version === 1)
            continue
          }
          if (value === undefined || value === false) continue
          w.byte(id)
          const entries = list(value)
          switch (id) {
            case 5:
            case 6:
              writeRanges(w, entries)
              break
            case 16:
              writeTrie(w, entries.map(adEncode))
              break
            case 19:
            case 20:
              break
            case 21:
              w.len(Object.keys(value).length)
              for (const [name, items] of Object.entries(value)) {
                w.byte(iface(name))
                prefixes(items)
              }
              break
            case 22:
              prefixes(value)
              break
            default:
              w.len(entries.length)
              for (const v of entries) {
                if ([0, 7, 9].includes(id)) {
                  const n = u16(v, id)
                  w.byte(n >> 8)
                  w.byte(n & 255)
                } else if (id === 18) w.byte(iface(v))
                else w.string(v)
              }
          }
        }
        w.byte(255)
      }
      w.byte(row.invert ? 1 : 0)
    }
  }
  write(rules)
  return Buffer.concat([Buffer.from([83, 82, 83, version]), deflateSync(w.finish())])
}
