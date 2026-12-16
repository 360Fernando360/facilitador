-- Permissoes por modulo e consolidacao diaria de uso.
-- Ausencia de uma permissao explicita preserva o acesso atual (permitido).

create table if not exists public.member_module_permissions (
  organization_id uuid not null,
  user_id uuid not null,
  module_key text not null check (module_key in ('accesses','emissao','inter','nacional','plantao','comercial')),
  is_allowed boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id,user_id,module_key),
  foreign key (organization_id,user_id)
    references public.organization_members(organization_id,user_id)
    on delete cascade
);

create index if not exists member_module_permissions_user_idx
  on public.member_module_permissions(user_id,organization_id);

create table if not exists public.user_module_daily_usage (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  module_key text not null check (module_key in ('home','accesses','emissao','inter','nacional','plantao','comercial','admin')),
  usage_date date not null,
  open_count integer not null default 0 check (open_count >= 0),
  active_seconds integer not null default 0 check (active_seconds >= 0),
  last_used_at timestamptz not null default now(),
  primary key (organization_id,user_id,module_key,usage_date)
);

create index if not exists user_module_daily_usage_date_idx
  on public.user_module_daily_usage(organization_id,usage_date desc,module_key);

alter table public.member_module_permissions enable row level security;
alter table public.user_module_daily_usage enable row level security;

revoke all on public.member_module_permissions from anon,authenticated;
grant select,insert,update,delete on public.member_module_permissions to authenticated;
revoke all on public.user_module_daily_usage from anon,authenticated;
grant select on public.user_module_daily_usage to authenticated;

drop policy if exists "users can read own module permissions" on public.member_module_permissions;
create policy "users can read own module permissions"
on public.member_module_permissions for select to authenticated
using (
  user_id = (select auth.uid())
  and organization_id in (select public.current_organization_ids())
);

drop policy if exists "admins can read module permissions" on public.member_module_permissions;
create policy "admins can read module permissions"
on public.member_module_permissions for select to authenticated
using (public.is_organization_admin(organization_id));

drop policy if exists "admins can insert module permissions" on public.member_module_permissions;
create policy "admins can insert module permissions"
on public.member_module_permissions for insert to authenticated
with check (
  public.is_organization_admin(organization_id)
  and updated_by = (select auth.uid())
);

drop policy if exists "admins can update module permissions" on public.member_module_permissions;
create policy "admins can update module permissions"
on public.member_module_permissions for update to authenticated
using (public.is_organization_admin(organization_id))
with check (
  public.is_organization_admin(organization_id)
  and updated_by = (select auth.uid())
);

drop policy if exists "admins can delete module permissions" on public.member_module_permissions;
create policy "admins can delete module permissions"
on public.member_module_permissions for delete to authenticated
using (public.is_organization_admin(organization_id));

drop policy if exists "admins can read module usage" on public.user_module_daily_usage;
create policy "admins can read module usage"
on public.user_module_daily_usage for select to authenticated
using (public.is_organization_admin(organization_id));

create or replace function public.get_module_usage_summary(start_date date)
returns table (
  user_id uuid,
  module_key text,
  open_count bigint,
  active_seconds bigint,
  last_used_at timestamptz
)
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  actor_organization_id uuid;
begin
  select organization_id into actor_organization_id
  from public.organization_members
  where user_id = auth.uid()
    and role = 'admin'
    and is_active;

  if actor_organization_id is null or not public.is_daily_session_valid() then
    raise exception 'Operacao nao autorizada';
  end if;

  return query
  select usage.user_id,
         usage.module_key,
         sum(usage.open_count)::bigint,
         sum(usage.active_seconds)::bigint,
         max(usage.last_used_at)
  from public.user_module_daily_usage as usage
  where usage.organization_id = actor_organization_id
    and usage.usage_date >= greatest(coalesce(start_date,(now() at time zone 'America/Sao_Paulo')::date - 29),(now() at time zone 'America/Sao_Paulo')::date - 366)
  group by usage.user_id,usage.module_key;
end;
$$;

revoke all on function public.get_module_usage_summary(date) from public,anon;
grant execute on function public.get_module_usage_summary(date) to authenticated;

create or replace function public.track_user_activity(page_name text, new_session boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_organization_id uuid;
  previous_page text;
  previous_seen_at timestamptz;
  elapsed_seconds integer := 0;
  safe_page_name text := left(coalesce(nullif(btrim(page_name),''),'home'),50);
  usage_day date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not public.is_daily_session_valid() then
    raise exception 'Sessao diaria expirada';
  end if;

  if safe_page_name not in ('home','accesses','emissao','inter','nacional','plantao','comercial','admin') then
    safe_page_name := 'home';
  end if;

  select organization_id into actor_organization_id
  from public.organization_members
  where user_id = actor_id
    and is_active;

  if actor_id is null or actor_organization_id is null then
    raise exception 'Usuario sem organizacao vinculada';
  end if;

  select current_page,last_seen_at into previous_page,previous_seen_at
  from public.user_activity
  where user_id = actor_id
  for update;

  if not new_session and previous_seen_at is not null and now() - previous_seen_at <= interval '5 minutes' then
    elapsed_seconds := greatest(0,least(300,floor(extract(epoch from (now() - previous_seen_at)))::integer));
  end if;

  if previous_page is not null and elapsed_seconds > 0 then
    insert into public.user_module_daily_usage
      (organization_id,user_id,module_key,usage_date,open_count,active_seconds,last_used_at)
    values
      (actor_organization_id,actor_id,previous_page,usage_day,0,elapsed_seconds,now())
    on conflict (organization_id,user_id,module_key,usage_date) do update set
      active_seconds = public.user_module_daily_usage.active_seconds + excluded.active_seconds,
      last_used_at = now();
  end if;

  if new_session or previous_page is distinct from safe_page_name then
    insert into public.user_module_daily_usage
      (organization_id,user_id,module_key,usage_date,open_count,active_seconds,last_used_at)
    values
      (actor_organization_id,actor_id,safe_page_name,usage_day,1,0,now())
    on conflict (organization_id,user_id,module_key,usage_date) do update set
      open_count = public.user_module_daily_usage.open_count + 1,
      last_used_at = now();
  end if;

  insert into public.user_activity (user_id,organization_id,current_page,session_started_at,last_seen_at)
  values (actor_id,actor_organization_id,safe_page_name,now(),now())
  on conflict (user_id) do update set
    organization_id = excluded.organization_id,
    current_page = excluded.current_page,
    session_started_at = case when new_session then now() else public.user_activity.session_started_at end,
    last_seen_at = now();

  insert into public.user_daily_usage (organization_id,user_id,usage_date,access_count,active_seconds,last_seen_at)
  values (actor_organization_id,actor_id,usage_day,case when new_session then 1 else 0 end,elapsed_seconds,now())
  on conflict (organization_id,user_id,usage_date) do update set
    access_count = public.user_daily_usage.access_count + excluded.access_count,
    active_seconds = public.user_daily_usage.active_seconds + excluded.active_seconds,
    last_seen_at = now();
end;
$$;

revoke all on function public.track_user_activity(text,boolean) from public,anon;
grant execute on function public.track_user_activity(text,boolean) to authenticated;
