import { isIPv6 } from 'node:net'
import { check } from './errors.js'

const decode = decodeURIComponent
const escape = encodeURIComponent
export const base64 = (data) => Buffer.from(data).toString('base64')
export const unbase = (data) => Buffer.from(data, 'base64').toString('utf8')
const body = (s) => s.slice(s.indexOf('://') + 3)

export function fromURI(line) {
  if (line.startsWith('vmess://')) {
    const p = JSON.parse(unbase(body(line)))
    check(!p.type || p.type === 'none' || p.net === 'grpc', '不支持 VMess 伪装')
    return {
      type: 'vmess',
      name: p.ps,
      server: p.add,
      port: p.port,
      uuid: p.id,
      alterId: p.aid,
      cipher: p.scy || 'auto',
      tls: p.tls === 'tls',
      servername: p.sni || p.host,
      network: p.net,
      'ws-opts': { path: p.path, headers: { Host: p.host } },
      'grpc-opts': { 'grpc-service-name': p.path },
      'client-fingerprint': p.fp,
      alpn: p.alpn?.split(','),
      'skip-cert-verify': String(p.allowInsecure) === '1',
    }
  }
  // Pre-SIP002 Shadowsocks encoded the entire authority as one base64 string.
  if (line.startsWith('ss://') && !body(line).split('#')[0].includes('@')) {
    const [data, tag] = body(line).split('#')
    const plain = unbase(data)
    const index = plain.lastIndexOf('@')
    check(index > 0, 'SS 地址不完整')
    line = 'ss://' + escape(plain.slice(0, index)) + plain.slice(index) + '#' + (tag || '')
  }
  const u = new URL(line)
  const type = u.protocol === 'hy2:' ? 'hysteria2' : u.protocol.slice(0, -1)
  check(['ss', 'vless', 'trojan', 'hysteria2', 'tuic'].includes(type), '不支持的 URI 协议')
  const q = (key) => u.searchParams.get(key) || undefined
  check(!q('security') || ['tls', 'reality', 'none'].includes(q('security')), '不支持此安全选项')
  check(
    !q('plugin') && !q('mport') && (!q('encryption') || q('encryption') === 'none'),
    '不支持扩展插件或多端口'
  )
  const user = decode(u.username)
  const pass = decode(u.password)
  const n = {
    type,
    name: decode(u.hash.slice(1)),
    server: u.hostname,
    port: u.port || (type === 'hysteria2' ? 443 : 0),
    network: q('type'),
    tls: q('security') === 'tls' || q('security') === 'reality',
    servername: q('sni') || q('peer'),
    alpn: q('alpn')?.split(','),
    'client-fingerprint': q('fp'),
    'skip-cert-verify': ['1', 'true'].includes(q('insecure') || q('allowInsecure')),
    'ws-opts': { path: q('path'), headers: { Host: q('host') } },
    'grpc-opts': { 'grpc-service-name': q('serviceName') },
    'reality-opts':
      q('security') === 'reality' ? { 'public-key': q('pbk'), 'short-id': q('sid') } : undefined,
  }
  if (type === 'ss') {
    const auth = pass ? user + ':' + pass : user.includes(':') ? user : unbase(user)
    const split = auth.indexOf(':')
    check(split > 0, 'SS 密钥格式错误')
    n.cipher = auth.slice(0, split)
    n.password = auth.slice(split + 1)
  } else if (type === 'vless') {
    n.uuid = user
    n.flow = q('flow')
  } else if (type === 'tuic') {
    n.uuid = user
    n.password = pass
    n['congestion-controller'] = q('congestion_control')
    n['udp-relay-mode'] = q('udp_relay_mode')
  } else {
    n.password = user + (pass ? ':' + pass : '')
    n.obfs = q('obfs')
    n['obfs-password'] = q('obfs-password')
  }
  return n
}

export function toURI(n) {
  const host = isIPv6(n.server) ? '[' + n.server + ']' : n.server
  const addr = '@' + host + ':' + n.port
  const name = '#' + escape(n.name)
  if (n.type === 'ss') {
    const auth = n.cipher.startsWith('2022-')
      ? n.cipher + ':' + escape(n.password)
      : Buffer.from(n.cipher + ':' + n.password).toString('base64url')
    return 'ss://' + auth + addr + name
  }
  const ws = n['ws-opts']
  const service = n['grpc-opts']?.['grpc-service-name']
  const reality = n['reality-opts']
  const sni = n.servername || n.sni
  if (n.type === 'vmess') {
    return (
      'vmess://' +
      base64(
        JSON.stringify({
          v: '2',
          ps: n.name,
          add: n.server,
          port: String(n.port),
          id: n.uuid,
          aid: String(n.alterId),
          scy: n.cipher,
          net: n.network || 'tcp',
          type: 'none',
          host: ws?.headers?.Host,
          path: ws?.path || service,
          tls: n.tls ? 'tls' : '',
          sni,
          fp: n['client-fingerprint'],
          alpn: n.alpn?.join(','),
          allowInsecure: n['skip-cert-verify'] ? '1' : undefined,
        })
      )
    )
  }
  check(
    ['vless', 'trojan', 'hysteria2', 'tuic'].includes(n.type),
    '通用链接不支持 HTTP 和 SOCKS5，请改用完整配置'
  )
  const params = new URLSearchParams()
  const insecure = n['skip-cert-verify'] ? '1' : undefined
  const fields = {
    sni,
    alpn: n.alpn?.join(','),
    fp: n['client-fingerprint'],
    type: n.network,
    path: ws?.path,
    host: ws?.headers?.Host,
    serviceName: service,
    flow: n.flow,
    pbk: reality?.['public-key'],
    sid: reality?.['short-id'],
    obfs: n.obfs,
    'obfs-password': n['obfs-password'],
    congestion_control: n['congestion-controller'],
    udp_relay_mode: n['udp-relay-mode'],
  }
  if (n.type === 'trojan' || n.type === 'vless') {
    fields.security = reality ? 'reality' : n.tls || n.type === 'trojan' ? 'tls' : 'none'
    if (n.type === 'vless') fields.encryption = 'none'
    fields.allowInsecure = insecure
  } else fields.insecure = insecure
  for (const [k, v] of Object.entries(fields)) if (v) params.set(k, v)
  const auth = n.type === 'tuic' ? n.uuid + ':' + escape(n.password) : escape(n.uuid || n.password)
  return n.type + '://' + auth + addr + (params.size ? '?' + params : '') + name
}
