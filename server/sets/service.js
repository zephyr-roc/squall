import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { hash } from '../nodes.js'
import { check } from '../errors.js'
import { identity, id, label } from '../compose.js'
import { exportSet, parseSet } from './convert.js'
import { minorFor } from './srs.js'

const schema = z.object({
  ...identity,
  name: label,
  type: z.enum(['file', 'remote']),
  input: z.string().min(1).max(5700000),
  binary: z.boolean().default(false),
  ttl: z.number().int().min(5).max(10080).default(1440),
})
const token = () => randomBytes(32).toString('base64url')
export function brief(s) {
  const { rules, token, input, ...summary } = s
  return summary
}

async function load(s, fetcher, env) {
  const bytes =
    s.type === 'remote'
      ? await fetcher({ ...s, kind: 'ruleset', ua: 'Squall/0.2' }, env)
      : Buffer.from(s.input, s.binary ? 'base64' : 'utf8')
  const result = await parseSet(bytes)
  return { ...s, ...result, stale: false, lastGood: Date.now() }
}
function due(s, allowance = 0) {
  return (
    s.type === 'remote' &&
    s.enabled &&
    Date.now() - s.updated + allowance >= (s.stale ? 5 : s.ttl) * 60000
  )
}
async function sync(s, db, fetcher, env, force = false, allowance = 0) {
  if (!force && !due(s, allowance)) return s
  let next
  try {
    next = await load(s, fetcher, env)
    // Existing clients cache a particular provider behavior and binary generation.
    check(
      s.behavior === next.behavior && next.minimum <= s.minimum,
      '上游改变了规则类别或最低格式版本，请编辑后重新确认'
    )
  } catch (e) {
    if (force) throw e
    next = { ...s, stale: true }
  }
  try {
    return await db.save(next, 'ruleset')
  } catch (e) {
    if (e.status === 409) return db.get(s.id, 'ruleset')
    throw e
  }
}

// The scheduler can only refresh due entries. Claim a shared time slot in
// Postgres before reading any private data. No user-supplied destinations.
export async function scheduled(request, db, fetcher, env) {
  check(request.method === 'POST', '请求方式不正确', 405)
  if (await db.claim()) {
    // A few seconds' scheduling jitter should not turn a daily interval into two days.
    const allowance = 60000
    const pending = (await db.read({ kind: 'ruleset', brief: true })).filter((s) => due(s, allowance))
    const worker = async () => {
      while (pending.length) {
        const item = pending.shift()
        try {
          const s = await db.get(item.id, 'ruleset')
          await sync(s, db, fetcher, env, false, allowance)
        } catch {
          /* One failed upstream must not stop other refreshes. */
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
  }
  return new Response(null, { status: 204 })
}

export async function ruleFeed(request, url, key, db, fetcher, env) {
  check(['GET', 'HEAD'].includes(request.method) && /^[\w-]{43}$/.test(key), '无效规则集', 404)
  const [record] = await db.read({ kind: 'ruleset', digest: hash(key) })
  check(record?.enabled && record.token === key, '无效规则集', 404)
  const s = await sync(record, db, fetcher, env)
  check(s.enabled && s.token === key, '无效规则集', 404)
  check(
    !s.stale || Date.now() - s.lastGood <= Math.max(s.ttl * 60000, 86400000) + 86400000,
    '上游缓存过期',
    503
  )
  const query = url.searchParams
  const minor = minorFor(query.get('sb'), request.headers.get('user-agent'))
  const { data, ext, mime } = await exportSet(
    s,
    query.get('format') || 'clash',
    minor,
    query.get('policy')
  )
  return new Response(request.method === 'HEAD' ? null : data, {
    headers: {
      'content-type': mime,
      'content-disposition': 'attachment; filename="squall.' + ext + '"',
      'x-squall-stale': String(s.stale),
    },
  })
}

export async function manageSet(action, body, db, fetcher, env) {
  if (action === 'setSave') {
    const data = schema.parse(body)
    const old = data.id ? await db.get(data.id, 'ruleset') : null
    check(!old || old.name === data.name, '引用名称不能修改，请创建新的规则集')
    const next = await load(
      { ...data, token: old?.token || token(), enabled: old?.enabled ?? true },
      fetcher,
      env
    )
    return Response.json(brief(await db.save(next, 'ruleset')))
  }
  const s = await db.get(id.parse(body.id), 'ruleset')
  switch (action) {
    case 'setInput':
      return Response.json({ input: s.input, binary: s.binary })
    case 'setSync':
      check(s.type === 'remote', '本地规则集没有上游')
      return Response.json(brief(await sync(s, db, fetcher, env, true)))
    case 'setPublish': {
      check(s.rev === body.rev, '规则集已更新，请重新加载', 409)
      const change = z.enum(['pause', 'resume', 'rotate']).parse(body.change)
      if (change === 'rotate') s.token = token()
      else s.enabled = change === 'resume'
      return Response.json(brief(await db.save(s, 'ruleset')))
    }
    case 'setExport': {
      const format = z.string().parse(body.format)
      const result = await exportSet(s, format, minorFor(body.sb), body.policy)
      const query = new URLSearchParams({ format })
      if (['singbox', 'srs'].includes(format) && body.sb) query.set('sb', body.sb)
      if (format === 'qx' && body.policy) query.set('policy', body.policy)
      const path = s.enabled ? '/rules/' + s.token + '?' + query.toString() : null
      if (body.linkOnly) return Response.json({ path })
      const { ext, mime, data } = result
      return Response.json({ path, ext, mime, base64: Buffer.from(data).toString('base64') })
    }
    default:
      check(false, '接口不存在', 404)
  }
}
