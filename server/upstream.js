import { BlockList, isIP } from 'node:net'
import { lookup } from 'node:dns'
import { get } from 'node:https'
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib'
import { check, Problem } from './errors.js'
import { MAX_SOURCE } from './nodes.js'

const denied = new BlockList()
for (const [ip, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
  ['168.63.129.16', 32],
])
  denied.addSubnet(ip, prefix)
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
denied.addSubnet('2001::', 23, 'ipv6')
denied.addSubnet('2001:db8::', 32, 'ipv6')
denied.addSubnet('2002::', 16, 'ipv6')
denied.addSubnet('3fff::', 20, 'ipv6')

export function publicIP(ip) {
  if (isIP(ip) === 4) return !denied.check(ip)
  return isIP(ip) === 6 && globalV6.check(ip, 'ipv6') && !denied.check(ip, 'ipv6')
}

export function safeURL(input, allow = '') {
  let url
  try {
    url = new URL(input)
  } catch {
    throw new Problem('订阅链接无效')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  check(
    url.protocol === 'https:' && !url.username && !url.password && host && input.length <= 8192,
    '只允许不含用户信息的 HTTPS 订阅链接'
  )
  check(
    isIP(host)
      ? publicIP(host)
      : host.includes('.') && !/(^|\.)(localhost|internal|local|lan)$/i.test(host),
    '仅允许访问公网地址'
  )
  if (allow.trim())
    check(
      allow
        .toLowerCase()
        .split(',')
        .map((s) => s.trim())
        .includes(host),
      '域名未列入允许列表'
    )
  return url
}

// Validate the actual DNS results used by this socket. No second resolution on connect.
function publicLookup(host, opts, cb) {
  lookup(host, { all: true, verbatim: false }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every((a) => publicIP(a.address)))
      return cb(new Error('DNS refused'))
    const first = addresses[0]
    if (opts.all) cb(null, addresses)
    else cb(null, first.address, first.family)
  })
}

function fetchOnce(url, ua, signal, binary) {
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        agent: false,
        signal,
        lookup: publicLookup,
        headers: { 'user-agent': ua, 'accept-encoding': 'gzip, deflate, br' },
      },
      async (res) => {
        try {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            resolve({ redirect: new URL(res.headers.location, url).href })
            return
          }
          check(res.statusCode === 200, '上游返回 HTTP ' + res.statusCode, 502)
          const decoder = new Map([
            ['gzip', createGunzip],
            ['deflate', createInflate],
            ['br', createBrotliDecompress],
          ]).get(res.headers['content-encoding'])
          const stream = decoder ? res.pipe(decoder()) : res
          if (decoder) res.on('error', (e) => stream.destroy(e))
          const chunks = []
          let size = 0
          for await (const chunk of stream) {
            size += chunk.length
            check(size <= (binary ? 2 : 1) * MAX_SOURCE, '上游内容过大', 413)
            chunks.push(chunk)
          }
          resolve({ body: binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8') })
        } catch (e) {
          reject(e)
        } finally {
          res.destroy()
        }
      }
    )
    req.on('error', reject)
  })
}

export async function download(src, env) {
  const signal = AbortSignal.timeout(8000)
  let input = src.input
  for (let i = 0; i < 4; i++) {
    const url = safeURL(input, env.SQUALL_ALLOWED_HOSTS)
    try {
      const { body, redirect } = await fetchOnce(url, src.ua, signal, src.kind === 'ruleset')
      if (!redirect) return body
      input = redirect
    } catch (e) {
      if (e instanceof Problem) throw e
      throw new Problem('无法连接上游，请检查 DNS、证书或网络区域', 502)
    }
  }
  throw new Problem('上游重定向过多', 502)
}
