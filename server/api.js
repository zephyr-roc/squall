import { manageSet, ruleFeed, scheduled } from './sets/service.js'
import { minorFor } from './sets/srs.js'
import { setNames } from './sets/providers.js'
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { parseNodes, hash } from './nodes.js'
import { importRules, sourceRules } from './rules.js'
import { store } from './store.js'
import { download } from './upstream.js'
import { check, Problem } from './errors.js'
import { compose, profileInput, id, identity, label, refs } from './compose.js'

const sourceInput = z.object({
  ...identity,
  name: label,
  type: z.enum(['remote', 'file', 'manual']),
  input: z.string().min(1).max(2097152),
  ttl: z.number().int().min(5).max(10080).default(360),
  ua: z
    .string()
    .regex(/^[\x20-\x7e]{1,180}$/)
    .default('clash.meta'),
})
const revision = z.object({ id, rev: z.number().int().positive() })
const token = () => randomBytes(32).toString('base64url')
const equal = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
function sign(time, secret) {
  return createHmac('sha256', secret)
    .update('squall/v1/session/' + time)
    .digest('base64url')
}

async function json(request) {
  check(request.headers.get('content-type')?.split(';')[0] === 'application/json', '需要 JSON', 415)
  const raw = await request.text()
  check(Buffer.byteLength(raw) <= 5 * 1024 * 1024, '请求太大', 413)
  let obj
  try {
    obj = JSON.parse(raw)
  } catch {}
  check(obj && typeof obj === 'object' && !Array.isArray(obj), '无效请求')
  return obj
}

function view(entry) {
  const { token: secret, input, nodes, ...rest } = entry
  if (nodes) rest.nodes = nodes.map(({ key, value: { name, type } }) => ({ key, name, type }))
  return rest
}

async function update(source, fetcher, env) {
  const body = source.type === 'remote' ? await fetcher(source, env) : source.input
  return { ...source, ...parseNodes(body), lastGood: Date.now(), stale: false }
}

async function refreshCached(src, db, fetcher, env) {
  if (src.type !== 'remote' || Date.now() - src.updated < (src.stale ? 5 : src.ttl) * 60000) return src
  let changed
  try {
    changed = await update(src, fetcher, env)
  } catch {
    changed = { ...src, stale: true }
  }
  if (changed.stale && Date.now() - changed.lastGood > Math.max(src.ttl * 60000, 86400000) + 86400000) {
    throw new Problem('上游缓存已过期', 503)
  }
  try {
    return await db.save(changed, 'source')
  } catch (e) {
    if (e.status === 409) return db.get(src.id, 'source')
    throw e
  }
}

export function formatOf(url, ua = '') {
  const format = url.searchParams.get('format')
  if (!format || format === 'auto')
    return /sing[-_ ]?box|hiddify|sfa\/|sfi\//i.test(ua) ? 'singbox' : 'clash'
  if (format === 'mihomo') return 'clash'
  if (format === 'sing-box') return 'singbox'
  return format
}

async function subscribe(request, url, key, env, rpc, fetcher) {
  check(['GET', 'HEAD'].includes(request.method) && /^[\w-]{43}$/.test(key), '无效订阅', 404)
  const db = store(env, rpc)
  const [p] = await db.read({ digest: hash(key) })
  check(p?.enabled && p.kind === 'profile' && equal(p.token, key), '无效订阅', 404)
  const entries = await db.read({ ids: refs(p), brief: true })
  const sources = await Promise.all(
    entries.map((s) => (s.kind === 'ruleset' ? s : refreshCached(s, db, fetcher, env)))
  )
  const ua = request.headers.get('user-agent')
  const result = compose(p, sources, formatOf(url, ua), {
    origin: url.origin,
    minor: minorFor(url.searchParams.get('sb'), ua),
  })
  const filename = encodeURIComponent(p.name).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16)
  )
  return new Response(request.method === 'HEAD' ? null : result.output, {
    headers: {
      'Content-Type': result.mime,
      'Content-Disposition':
        'attachment; filename="squall.' +
        result.ext +
        "\"; filename*=UTF-8''" +
        filename +
        '.' +
        result.ext,
      'Profile-Update-Interval': '6',
      'X-Squall-Stale': String(sources.some((s) => s.stale)),
    },
  })
}

async function admin(request, url, action, env, rpc, fetcher, local) {
  const secret = env.SQUALL_ADMIN_TOKEN
  check(secret?.length >= 32, '请设置至少 32 位的 SQUALL_ADMIN_TOKEN', 503)
  const origin = request.headers.get('origin')
  check(!origin || origin === url.origin, '跨站请求已阻止', 403)
  check(request.method === 'POST' && request.headers.get('x-squall') === '1', '请求方式不正确', 405)
  const name = local ? 'squall' : '__Host-squall'
  const sessionCookie = (value, ttl) =>
    name +
    '=' +
    value +
    '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' +
    ttl +
    (local ? '' : '; Secure')
  if (action === 'login' || action === 'logout') {
    const body = await json(request)
    const login = action === 'login'
    if (login) check(typeof body.key === 'string' && equal(body.key, secret), '管理密钥错误', 401)
    const expires = Date.now() + 43200000
    const value = login ? expires + '.' + sign(expires, secret) : ''
    return Response.json(
      { ok: true },
      { headers: { 'set-cookie': sessionCookie(value, login ? 43200 : 0) } }
    )
  }
  const cookie =
    request.headers
      .get('cookie')
      ?.split(/;\s*/)
      .find((v) => v.startsWith(name + '=')) || ''
  const [time, sig] = cookie.slice(name.length + 1).split('.')
  check(Number(time) > Date.now() && sig && equal(sig, sign(time, secret)), '请重新登录', 401)
  const body = await json(request)
  const db = store(env, rpc)
  if (action.startsWith('set')) return manageSet(action, body, db, fetcher, env)
  switch (action) {
    case 'list':
      return Response.json({ items: (await db.read({ brief: true })).map(view) })
    case 'source': {
      const src = sourceInput.parse(body)
      const next = await update(src, fetcher, env)
      return Response.json(view(await db.save(next, 'source')))
    }
    case 'input': {
      const { input } = await db.get(id.parse(body.id), 'source')
      return Response.json({ input })
    }
    case 'refresh': {
      const item = await db.get(id.parse(body.id), 'source')
      check(item.type === 'remote', '此来源没有上游')
      return Response.json(view(await db.save(await update(item, fetcher, env), 'source')))
    }
    case 'sourceRules': {
      const src = await db.get(id.parse(body.id), 'source')
      const raw = src.type === 'remote' ? await fetcher(src, env) : src.input
      return Response.json(sourceRules(raw))
    }
    case 'rules':
      return Response.json(importRules(body.raw, label.parse(body.target)))
    case 'preview':
    case 'profile': {
      const p = profileInput.parse(body)
      const ids = refs(p)
      check(ids.length <= 16, '同一方案最多合并 16 个来源')
      const nodeSources = await db.read({ ids, kind: 'source' })
      const names = setNames(p.rules)
      check(names.length <= 32, '每个方案最多引用 32 个规则集')
      const sets = names.length
        ? (await db.read({ kind: 'ruleset', brief: true })).filter((s) => names.includes(s.name))
        : []
      p.setIds = sets.map((s) => s.id)
      const sources = [...nodeSources, ...sets]
      const format =
        action === 'preview'
          ? body.format
          : sets.some((s) => s.behavior === 'sing-only')
            ? 'singbox'
            : 'clash'
      const result = compose(p, sources, format, {
        origin: url.origin,
        minor: action === 'preview' ? minorFor(body.sb) : 14,
      })
      if (action === 'preview') return Response.json(result)
      const previous = p.id ? await db.get(p.id, 'profile') : null
      return Response.json(
        view(
          await db.save(
            { ...p, token: previous?.token || token(), enabled: previous?.enabled ?? true },
            'profile'
          )
        )
      )
    }
    case 'link': {
      const p = await db.get(id.parse(body.id), 'profile')
      check(p.enabled, '此方案已暂停')
      return Response.json({ path: '/sub/' + p.token })
    }
    case 'publish': {
      const { id, rev } = revision.parse(body)
      const p = await db.get(id, 'profile')
      const change = z.enum(['pause', 'resume', 'rotate']).parse(body.change)
      if (change === 'rotate') p.token = token()
      else p.enabled = change === 'resume'
      return Response.json(view(await db.save({ ...p, rev }, 'profile')))
    }
    case 'remove':
      await db.remove(revision.parse(body))
      return Response.json({ ok: true })
    default:
      throw new Problem('接口不存在', 404)
  }
}

export async function handle(request, env, { rpc, fetcher = download, local = false } = {}) {
  const url = new URL(request.url)
  const [, route, action, extra] = url.pathname.split('/')
  let response
  try {
    check(!extra && action && ['api', 'sub', 'rules'].includes(route), '接口不存在', 404)
    if (route === 'rules') response = await ruleFeed(request, url, action, store(env, rpc), fetcher, env)
    else if (route === 'api' && action === 'sync')
      response = await scheduled(request, store(env, rpc), fetcher, env)
    else
      response =
        route === 'sub'
          ? await subscribe(request, url, action, env, rpc, fetcher)
          : await admin(request, url, action, env, rpc, fetcher, local)
  } catch (e) {
    let status = e instanceof Problem ? e.status : 500
    let error = e instanceof Problem ? e.message : '服务暂时不可用'
    if (e instanceof z.ZodError) {
      status = 400
      error =
        '请检查输入 · ' + e.issues[0].path.join('.') + '（名称不能为空或包含逗号，每个组至少选一个来源）'
    }
    if (route === 'rules') error = status === 404 ? '无效规则集' : '无法生成此格式或版本的规则集'
    if (route === 'sub')
      error = status === 404 ? '订阅无效或已暂停' : '无法生成此订阅，请联系管理员检查方案和上游'
    response = Response.json({ error }, { status })
  }
  response.headers.set('Cache-Control', 'private, no-store, max-age=0')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  return response
}
