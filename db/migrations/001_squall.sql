-- The Data API exposes the public schema. Only the cloud function may access these objects.
create table if not exists public.squall_entries (
  id uuid primary key,
  kind text not null check (kind in ('source','profile')),
  rev integer not null default 1,
  payload text not null,
  digest text unique,
  sources uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
-- Upgrade 0.1 databases in place. Replacing the check constraint keeps all rows.
alter table public.squall_entries drop constraint if exists squall_entries_kind_check;
alter table public.squall_entries add constraint squall_entries_kind_check check(kind in ('source','profile','ruleset'));
alter table public.squall_entries add column if not exists summary text;
alter table public.squall_entries add column if not exists set_key text;
create unique index if not exists squall_set_names on public.squall_entries(set_key);
create table if not exists public.squall_schedule (
  id integer primary key, until_at timestamptz not null
);
alter table public.squall_schedule enable row level security;
revoke all on public.squall_schedule from public, anon, authenticated;
grant select, insert, update on public.squall_schedule to service_role;
alter table public.squall_entries enable row level security;
revoke all on public.squall_entries from public, anon, authenticated;
grant select, insert, update, delete on public.squall_entries to service_role;

create or replace function public.squall_read(q jsonb)
returns jsonb language sql stable security invoker set search_path = pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'kind',kind,'rev',rev,'payload',case when q->>'brief'='true' then coalesce(summary,payload) else payload end
  ) order by created_at), '[]'::jsonb)
  from public.squall_entries
  where (not (q ? 'ids') or (q->'ids') ? id::text)
    and (not (q ? 'kind') or kind = q->>'kind')
    and (not (q ? 'digest') or digest = q->>'digest');
$$;

-- Serialize mutations in this single-admin workspace. Version checks stop a late
-- refresh from overwriting a newer edit or recreating a deleted subscription.
create or replace function public.squall_write(q jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  item uuid := (q->>'id')::uuid;
  expected integer := (q->>'rev')::integer;
  links uuid[] := array(select jsonb_array_elements_text(q->'sources')::uuid);
begin
  if q->>'op' = 'claim' then
    insert into public.squall_schedule(id,until_at) values(1,now()+interval '15 minutes')
    on conflict (id) do update set until_at=excluded.until_at
      where public.squall_schedule.until_at <= now();
    if found then return '"ok"'::jsonb; end if;
    return '"busy"'::jsonb;
  end if;
  lock table public.squall_entries in share row exclusive mode;
  if q->>'op' = 'remove' then
    if exists (select from public.squall_entries where item = any(sources)) then
      return '"in_use"'::jsonb;
    end if;
    delete from public.squall_entries where id=item and rev=expected;
    if not found then return '"conflict"'::jsonb; end if;
  else
    if cardinality(links) <> (select count(*) from public.squall_entries where id=any(links) and kind in ('source','ruleset')) then
      return '"missing"'::jsonb;
    end if;
    if exists(select from public.squall_entries where set_key=q->>'setKey' and id<>item) then
      return '"duplicate"'::jsonb;
    end if;
    if expected = 0 then
      insert into public.squall_entries(id,kind,payload,digest,sources,summary,set_key)
        values(item,q->>'kind',q->>'payload',q->>'digest',links,q->>'summary',q->>'setKey');
    else
      update public.squall_entries set rev=rev+1,payload=q->>'payload',digest=q->>'digest',sources=links,summary=q->>'summary',set_key=q->>'setKey'
        where id=item and kind=q->>'kind' and rev=expected;
      if not found then return '"conflict"'::jsonb; end if;
    end if;
  end if;
  return '"ok"'::jsonb;
end
$$;
revoke execute on function public.squall_read(jsonb), public.squall_write(jsonb) from public, anon, authenticated;
grant execute on function public.squall_read(jsonb), public.squall_write(jsonb) to service_role;
