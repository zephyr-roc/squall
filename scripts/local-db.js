import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

export const migration = readFileSync(
  new URL('../db/migrations/001_squall.sql', import.meta.url),
  'utf8'
)

export async function localDB(path) {
  const db = new PGlite(path)
  await db.exec(
    "do $$ begin if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; create role anon; create role authenticated; end if; end $$;"
  )
  await db.exec(migration)
  const rpc = async (fn, q) => {
    if (!['squall_read', 'squall_write'].includes(fn)) throw Error('Unknown RPC')
    return db.transaction(async (tx) => {
      await tx.exec('set local role service_role')
      const r = await tx.query('select public.' + fn + '($1::jsonb) as result', [JSON.stringify(q)])
      return r.rows[0].result
    })
  }
  return { db, rpc }
}
