import { parse } from 'yaml'
import { createHash } from 'node:crypto'
import { check, Problem } from './errors.js'
import { fromURI, unbase } from './uri.js'

export const MAX_SOURCE = 2 * 1024 * 1024
export const hash = (text) => createHash('sha256').update(text).digest('hex')
const nonNodes = new Set([
  'direct',
  'block',
  'dns',
  'selector',
  'urltest',
  'url-test',
  'load-balance',
  'fallback',
  'select',
])
const types = new Set(['ss', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'http', 'socks5'])
const tlsAlways = ['trojan', 'hysteria2', 'tuic']
const bool = (v) => v === true || v === 1 || v === 'true' || v === '1'

function text(v, required = false) {
  if (!required && (v == null || v === '')) return undefined
  check(
    ['number', 'string'].includes(typeof v) &&
      String(v).length > 0 &&
      String(v).length < 4096 &&
      !/[\x00-\x1f\x7f]/.test(v),
    '缺少字段或字段格式错误'
  )
  return String(v)
}

function fromSing(p) {
  const t = p.tls || {}
  const x = p.transport || {}
  check(
    !p.detour && !p.plugin && !p.server_ports && !t.ech?.enabled && !t.certificate_path,
    '不支持链式代理、端口跳跃、插件或自定义 TLS'
  )
  check(p.type !== 'socks' || !p.version || p.version === '5', '仅支持 SOCKS5')
  return {
    type: { shadowsocks: 'ss', socks: 'socks5' }[p.type] || p.type,
    name: p.tag,
    server: p.server,
    port: p.server_port,
    uuid: p.uuid,
    flow: p.flow,
    username: p.username,
    password: p.password,
    cipher: p.method || p.security,
    alterId: p.alter_id,
    tls: t.enabled,
    servername: t.server_name,
    alpn: t.alpn,
    'skip-cert-verify': t.insecure,
    'client-fingerprint': t.utls?.enabled ? t.utls.fingerprint : undefined,
    'reality-opts': t.reality?.enabled
      ? { 'public-key': t.reality.public_key, 'short-id': t.reality.short_id }
      : undefined,
    network: x.type,
    'ws-opts': x,
    'grpc-opts': { 'grpc-service-name': x.service_name },
    obfs: p.obfs?.type,
    'obfs-password': p.obfs?.password,
    'congestion-controller': p.congestion_control,
    'udp-relay-mode': p.udp_relay_mode,
    udp: p.network !== 'tcp',
  }
}

// A strict field list keeps unrelated client settings and paths out of every export.
function normalize(p) {
  const type = text(p.type, true).toLowerCase()
  check(types.has(type), '不支持的协议')
  const server = text(p.server, true).replace(/^\[|\]$/g, '')
  const port = Number(p.port)
  check(
    server && !/[\s/?@#%\\]/.test(server) && Number.isInteger(port) && port > 0 && port <= 65535,
    '地址或端口错误'
  )
  const name = (text(p.name) || type + ' ' + server + ':' + port).trim()
  check(
    name && name.length <= 180 && !/^(?:__proto__|constructor|prototype)$/.test(name),
    '节点名称无效'
  )
  check(
    !p.plugin &&
      !p.ports &&
      !p['dialer-proxy'] &&
      !p['ech-opts']?.enable &&
      !p.fingerprint &&
      (!p.encryption || p.encryption === 'none'),
    '不支持插件、端口跳跃、链式代理、证书固定或扩展加密'
  )
  const n = { type, name, server, port }
  if (type !== 'http') n.udp = p.udp == null || bool(p.udp)
  if (['ss', 'trojan', 'tuic', 'hysteria2'].includes(type)) n.password = text(p.password, true)
  if (type === 'ss') n.cipher = text(p.cipher, true)
  if (['vmess', 'vless', 'tuic'].includes(type)) {
    n.uuid = text(p.uuid, true)
    check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(n.uuid), 'UUID 错误')
  }
  if (type === 'vmess') {
    n.cipher = text(p.cipher) || 'auto'
    n.alterId = Number(p.alterId || 0)
    check(Number.isInteger(n.alterId) && n.alterId >= 0, 'alterId 错误')
  }
  if (type === 'vless') n.flow = text(p.flow)
  if (type === 'tuic') {
    n['congestion-controller'] = text(p['congestion-controller']) || 'cubic'
    n['udp-relay-mode'] = text(p['udp-relay-mode']) || 'native'
  }
  if (type === 'hysteria2' && p.obfs) {
    check(p.obfs === 'salamander', '不支持的混淆方式')
    n.obfs = p.obfs
    n['obfs-password'] = text(p['obfs-password'], true)
  }
  if (['http', 'socks5'].includes(type)) {
    n.username = text(p.username)
    n.password = text(p.password)
  }
  if (tlsAlways.includes(type) || bool(p.tls) || p['reality-opts']) {
    check(!['socks5', 'ss'].includes(type), '该协议不支持附加 TLS')
    if (!tlsAlways.includes(type)) n.tls = true
    n[['vless', 'vmess'].includes(type) ? 'servername' : 'sni'] = text(p.servername || p.sni)
    if (bool(p['skip-cert-verify'])) n['skip-cert-verify'] = true
    if (p.alpn) {
      check(Array.isArray(p.alpn) && p.alpn.length < 32, 'ALPN 格式错误')
      n.alpn = p.alpn.map((v) => text(v, true))
    }
    if (p['client-fingerprint']) n['client-fingerprint'] = text(p['client-fingerprint'])
    const r = p['reality-opts']
    if (r) {
      check(type === 'vless', '仅支持 VLESS Reality')
      n['reality-opts'] = {
        'public-key': text(r['public-key'], true),
        'short-id': text(r['short-id']) || '',
      }
      n['client-fingerprint'] ||= 'chrome'
    }
  }
  if (p.network && p.network !== 'tcp') {
    check(
      ['vmess', 'vless', 'trojan'].includes(type) && ['ws', 'grpc'].includes(p.network),
      '不支持的传输方式'
    )
    n.network = p.network
    if (n.network === 'ws') {
      const ws = p['ws-opts'] || {}
      const h = ws.headers?.Host || ws.headers?.host || p['ws-headers']?.Host
      n['ws-opts'] = { path: text(ws.path || p['ws-path']) || '/' }
      if (h) n['ws-opts'].headers = { Host: text(Array.isArray(h) ? h[0] : h, true) }
    } else n['grpc-opts'] = { 'grpc-service-name': text(p['grpc-opts']?.['grpc-service-name']) || '' }
  }
  return JSON.parse(JSON.stringify(n))
}

export function toSing(n) {
  const p = {
    type: { ss: 'shadowsocks', socks5: 'socks' }[n.type] || n.type,
    tag: n.name,
    server: n.server,
    server_port: n.port,
    username: n.username,
    password: n.password,
    uuid: n.uuid,
    flow: n.flow,
  }
  if (n.type === 'ss') p.method = n.cipher
  if (n.type === 'vmess') Object.assign(p, { security: n.cipher, alter_id: n.alterId })
  if (n.type === 'tuic')
    Object.assign(p, {
      congestion_control: n['congestion-controller'],
      udp_relay_mode: n['udp-relay-mode'],
    })
  if (n.obfs) p.obfs = { type: n.obfs, password: n['obfs-password'] }
  if (n.udp === false) p.network = 'tcp'
  if (n.tls || tlsAlways.includes(n.type)) {
    const r = n['reality-opts']
    p.tls = {
      enabled: true,
      server_name: n.servername || n.sni,
      alpn: n.alpn,
      insecure: n['skip-cert-verify'],
    }
    if (n['client-fingerprint']) p.tls.utls = { enabled: true, fingerprint: n['client-fingerprint'] }
    if (r) p.tls.reality = { enabled: true, public_key: r['public-key'], short_id: r['short-id'] }
  }
  if (n.network === 'ws') p.transport = { type: 'ws', ...n['ws-opts'] }
  if (n.network === 'grpc')
    p.transport = { type: 'grpc', service_name: n['grpc-opts']['grpc-service-name'] }
  return p
}

export function readConfig(raw) {
  check(typeof raw === 'string' && Buffer.byteLength(raw) <= MAX_SOURCE, '文件上限为 2 MiB')
  try {
    return JSON.parse(raw)
  } catch {}
  try {
    return parse(raw, { maxAliasCount: 60, logLevel: 'error', merge: true })
  } catch {
    throw new Problem('无法解析 YAML / JSON，请检查缩进、重复键与锚点')
  }
}

export function parseNodes(raw) {
  check(
    typeof raw === 'string' && raw.trim() && Buffer.byteLength(raw) <= MAX_SOURCE,
    '订阅为空或超过 2 MiB'
  )
  let content = raw.trim()
  let format = 'URI'
  if (/^[a-z0-9+/_=\s-]+$/i.test(content)) {
    content = unbase(content).trim()
    format = 'Base64'
  }
  const items = content
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'))
  let rows = items
  if (!/^[\w+-]+:\/\//.test(items[0])) {
    const doc = readConfig(content)
    const list = Array.isArray(doc) ? doc : doc?.proxies || doc?.outbounds || (doc?.type ? [doc] : null)
    check(Array.isArray(list), '请提供含 proxies 或 outbounds 的配置，或每行一条节点 URI')
    rows = list
    format = doc?.outbounds || list.some((p) => p?.server_port) ? 'sing-box' : 'Clash'
  }
  check(rows.length <= 3000, '单个来源最多 3000 项')
  const nodes = [],
    skipped = [],
    counts = new Map()
  let size = 0
  for (const [i, row] of rows.entries()) {
    if (nonNodes.has(row?.type)) continue
    try {
      const n = normalize(
        typeof row === 'string' ? fromURI(row) : row?.server_port != null ? fromSing(row) : row
      )
      // Match a hand-picked node across password and address rotations.
      const key = JSON.stringify([n.name, n.type])
      const nth = counts.get(key) || 0
      counts.set(key, nth + 1)
      size += Buffer.byteLength(JSON.stringify(n))
      nodes.push({ key: hash(key + nth).slice(0, 24), value: n })
    } catch (e) {
      skipped.push('第 ' + (i + 1) + ' 项 · ' + (e instanceof Problem ? e.message : '节点格式错误'))
    }
  }
  check(nodes.length, skipped[0] || '未找到可用节点，暂不展开远程提供器')
  check(size <= 3 * 1024 * 1024, '展开后的配置过大')
  return { nodes, format, skipped }
}
