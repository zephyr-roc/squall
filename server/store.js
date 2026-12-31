import { createClient } from '@edgeone/makers-pg'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { hash } from './nodes.js'
import { check, Problem } from './errors.js'
import { refs } from './compose.js'

function aad({ id, kind, rev }) {
  return Buffer.from([id, kind, rev].join('/'))
}

function seal(key, entry) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad(entry))
  const data = gzipSync(JSON.stringify(entry))
  return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString('base64')
}

function unseal(key, row) {
  try {
    const buf = Buffer.from(row.payload, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
    cipher.setAAD(aad(row))
    cipher.setAuthTag(buf.subarray(-16))
    const data = Buffer.concat([cipher.update(buf.subarray(12, -16)), cipher.final()])
    return JSON.parse(gunzipSync(data, { maxOutputLength: 16 * 1024 * 1024 }).toString())
  } catch {
    throw new Problem('数据无法解密，请检查 SQUALL_DATA_KEY 是否与初次部署一致', 503)
  }
}

export function makers(env) {
  check(env.MY_PG_URL && env.MY_PG_SECRET_KEY, '请绑定 MY_PG 数据库并重新部署', 503)
  const db = createClient(env.MY_PG_URL, env.MY_PG_SECRET_KEY)
  return async (fn, q) => {
    const { data, error } = await db.rpc(fn, { q })
    check(!error && data != null, 'PostgreSQL 请求失败，请检查数据库绑定与迁移脚本', 503)
    // Makers wraps scalar RPC results in a one-element array. Reads already
    // return JSON arrays, while a write returns one status string.
    return fn === 'squall_write' ? data[0] : data
  }
}

export function store(env, rpc) {
  check(
    /^[a-f0-9]{64}$/i.test(env.SQUALL_DATA_KEY || '') && env.SQUALL_DATA_KEY !== env.SQUALL_ADMIN_TOKEN,
    '请单独设置 64 位十六进制的 SQUALL_DATA_KEY',
    503
  )
  const key = Buffer.from(env.SQUALL_DATA_KEY, 'hex')
  rpc ||= makers(env)
  async function read(query = {}) {
    return (await rpc('squall_read', query)).map((row) => unseal(key, row))
  }
  async function write(q) {
    const status = await rpc('squall_write', q)
    check(status !== 'duplicate', '已有同名规则集', 409)
    check(status !== 'in_use', '此来源仍在使用，请先从关联方案中移除', 409)
    check(status !== 'missing', '关联的来源已删除，请刷新页面', 409)
    check(status === 'ok', '内容已变更，请重新加载后再试', 409)
  }
  return {
    read,
    claim: async () => (await rpc('squall_write', { op: 'claim' })) === 'ok',
    async get(id, kind) {
      const [entry] = await read({ ids: [id] })
      check(entry && (!kind || entry.kind === kind), '记录不存在', 404)
      return entry
    },
    async save(data, kind) {
      const rev = data.rev || 0
      check(Boolean(data.id) === Boolean(rev), '记录版本无效')
      const entry = { ...data, kind, id: data.id || randomUUID(), rev: rev + 1, updated: Date.now() }
      const brief = kind === 'ruleset' ? { ...entry, input: undefined, rules: undefined } : null
      await write({
        setKey: brief ? hash(entry.name) : null,
        summary: brief ? seal(key, brief) : null,
        id: entry.id,
        kind,
        rev,
        payload: seal(key, entry),
        sources: kind === 'profile' ? refs(entry) : [],
        digest: entry.token && entry.enabled ? hash(entry.token) : null,
      })
      return entry
    },
    remove: ({ id, rev }) => write({ id, rev, op: 'remove' }),
  }
}
