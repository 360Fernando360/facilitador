-- Evita ambiguidade entre a coluna da tabela e a coluna de retorno user_id.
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
  select membership.organization_id into actor_organization_id
  from public.organization_members as membership
  where membership.user_id = auth.uid()
    and membership.role = 'admin'
    and membership.is_active;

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
